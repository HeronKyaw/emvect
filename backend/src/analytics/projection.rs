use std::time::Instant;

use serde::{Deserialize, Serialize};

const UMAP_PRE_PCA_DIMS: usize = 32;

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum ProjectionMethod {
    Pca,
    Umap,
}

#[derive(Debug, Clone, Serialize)]
pub struct ProjectionResult {
    pub coords: Vec<[f32; 3]>,
    pub dims: usize,
    pub method: String,
    pub elapsed_ms: u64,
    pub explained_variance: Vec<f32>,
}

pub fn compute_projection(
    vectors: &[Vec<f32>],
    method: ProjectionMethod,
    dims: usize,
) -> Result<ProjectionResult, String> {
    let start = Instant::now();
    let out_dims = if dims == 2 { 2 } else { 3 };
    let n = vectors.len();

    if n == 0 {
        return Ok(ProjectionResult {
            coords: Vec::new(),
            dims: out_dims,
            method: match method {
                ProjectionMethod::Pca => "pca".to_string(),
                ProjectionMethod::Umap => "umap".to_string(),
            },
            elapsed_ms: 0,
            explained_variance: Vec::new(),
        });
    }

    let d = vectors.iter().map(|v| v.len()).max().unwrap_or(0);
    if d == 0 {
        return Ok(ProjectionResult {
            coords: vec![[0.0, 0.0, 0.0]; n],
            dims: out_dims,
            method: match method {
                ProjectionMethod::Pca => "pca".to_string(),
                ProjectionMethod::Umap => "umap".to_string(),
            },
            elapsed_ms: start.elapsed().as_millis() as u64,
            explained_variance: vec![0.0; out_dims],
        });
    }

    let centered = build_centered_matrix(vectors, n, d);
    run_projection_on_centered(centered, n, d, method, out_dims, start)
}

/// Owned variant that drops the input `Vec<Vec<f32>>` immediately after centering
/// into a single flat `Vec<f32>` buffer, cutting peak RAM ~4x on high-dim samples.
pub fn compute_projection_owned(
    vectors: Vec<Vec<f32>>,
    method: ProjectionMethod,
    dims: usize,
) -> Result<ProjectionResult, String> {
    let start = Instant::now();
    let out_dims = if dims == 2 { 2 } else { 3 };
    let n = vectors.len();

    if n == 0 {
        return Ok(ProjectionResult {
            coords: Vec::new(),
            dims: out_dims,
            method: match method {
                ProjectionMethod::Pca => "pca".to_string(),
                ProjectionMethod::Umap => "umap".to_string(),
            },
            elapsed_ms: 0,
            explained_variance: Vec::new(),
        });
    }

    let d = vectors.iter().map(|v| v.len()).max().unwrap_or(0);
    if d == 0 {
        return Ok(ProjectionResult {
            coords: vec![[0.0, 0.0, 0.0]; n],
            dims: out_dims,
            method: match method {
                ProjectionMethod::Pca => "pca".to_string(),
                ProjectionMethod::Umap => "umap".to_string(),
            },
            elapsed_ms: start.elapsed().as_millis() as u64,
            explained_variance: vec![0.0; out_dims],
        });
    }

    let centered = build_centered_matrix(&vectors, n, d);
    drop(vectors);
    run_projection_on_centered(centered, n, d, method, out_dims, start)
}

fn build_centered_matrix(vectors: &[Vec<f32>], n: usize, d: usize) -> Vec<f32> {
    let mut mean = vec![0.0f64; d];
    for row in vectors {
        for (j, &val) in row.iter().enumerate() {
            if val.is_finite() {
                mean[j] += val as f64;
            }
        }
    }
    let inv_n = 1.0 / (n as f64);
    for m in &mut mean {
        *m *= inv_n;
    }

    let mut centered = vec![0.0f32; n * d];
    for (i, row) in vectors.iter().enumerate() {
        let base = i * d;
        for j in 0..d {
            let v = row.get(j).copied().unwrap_or(0.0);
            let val = if v.is_finite() { v as f64 } else { 0.0 } - mean[j];
            centered[base + j] = val as f32;
        }
    }
    centered
}

fn run_projection_on_centered(
    mut centered: Vec<f32>,
    n: usize,
    d: usize,
    method: ProjectionMethod,
    out_dims: usize,
    start: Instant,
) -> Result<ProjectionResult, String> {
    let (final_coords, explained_variance) = match method {
        ProjectionMethod::Pca => compute_pca_coords_in_place(&mut centered, n, d, out_dims),
        ProjectionMethod::Umap => {
            if d > UMAP_PRE_PCA_DIMS && n > 3 {
                // Pre-reduce high-dimensional embeddings (e.g. 1536d/3072d) to 32 PCA dims
                // in-place, then drop the full centered matrix before UMAP k-NN.
                let k_pre = UMAP_PRE_PCA_DIMS.min(n - 1).min(d).max(out_dims);
                let (pre_matrix, all_explained) =
                    compute_pca_matrix_in_place(&mut centered, n, d, k_pre);
                drop(centered);
                let mut pca_init = vec![[0.0f32; 3]; n];
                for i in 0..n {
                    for c in 0..out_dims.min(k_pre) {
                        let val = pre_matrix[i * k_pre + c];
                        pca_init[i][c] = if val.is_finite() { val } else { 0.0 };
                    }
                }
                let umap_coords =
                    compute_umap_from_init(&pre_matrix, n, k_pre, out_dims, &pca_init);
                let explained = all_explained.into_iter().take(out_dims).collect();
                (umap_coords, explained)
            } else {
                // d <= 32, so cloning for PCA initialization is tiny (< 1 MB).
                let mut pca_work = centered.clone();
                let (pca_coords, explained) =
                    compute_pca_coords_in_place(&mut pca_work, n, d, out_dims);
                drop(pca_work);
                let umap_coords =
                    compute_umap_from_init(&centered, n, d, out_dims, &pca_coords);
                (umap_coords, explained)
            }
        }
    };

    let elapsed_ms = start.elapsed().as_millis() as u64;
    Ok(ProjectionResult {
        coords: final_coords,
        dims: out_dims,
        method: match method {
            ProjectionMethod::Pca => "pca".to_string(),
            ProjectionMethod::Umap => "umap".to_string(),
        },
        elapsed_ms,
        explained_variance,
    })
}

fn compute_pca_coords_in_place(
    work: &mut [f32],
    n: usize,
    d: usize,
    out_dims: usize,
) -> (Vec<[f32; 3]>, Vec<f32>) {
    if n <= 1 {
        return (vec![[0.0, 0.0, 0.0]; n], vec![0.0; out_dims]);
    }
    let (mat, explained) = compute_pca_matrix_in_place(work, n, d, out_dims);
    let mut coords = vec![[0.0f32; 3]; n];
    for i in 0..n {
        for c in 0..out_dims {
            let val = mat[i * out_dims + c];
            coords[i][c] = if val.is_finite() { val } else { 0.0 };
        }
    }
    (coords, explained)
}

/// Computes the top `k` principal component projections (n x k row-major) and
/// explained variance ratios using direct in-place deflated power iteration on X
/// (`O(n * d * k)`), avoiding any full matrix clone or `O(d^2)` covariance matrix.
fn compute_pca_matrix_in_place(
    work: &mut [f32],
    n: usize,
    d: usize,
    k: usize,
) -> (Vec<f32>, Vec<f32>) {
    let total_var: f64 = work
        .iter()
        .map(|&x| {
            let xf = x as f64;
            xf * xf
        })
        .sum::<f64>()
        .max(1e-12);
    let mut out = vec![0.0f32; n * k];
    let mut explained = Vec::with_capacity(k);

    let max_iters = if k > 6 { 18 } else { 32 };
    let mut v = vec![0.0f64; d];
    let mut xv = vec![0.0f64; n];
    let mut next_v = vec![0.0f64; d];

    for comp in 0..k {
        for (j, item) in v.iter_mut().enumerate() {
            *item = (((j * 37 + comp * 13 + 7) % 101) as f64) / 100.0 - 0.5;
        }
        normalize(&mut v);

        let mut sigma_sq = 0.0f64;
        for _ in 0..max_iters {
            // xv = X * v
            for i in 0..n {
                let row = &work[i * d..(i + 1) * d];
                let mut sum = 0.0f64;
                for j in 0..d {
                    sum += (row[j] as f64) * v[j];
                }
                xv[i] = sum;
            }
            // next_v = X^T * xv
            next_v.fill(0.0);
            for i in 0..n {
                let scale = xv[i];
                if scale == 0.0 {
                    continue;
                }
                let row = &work[i * d..(i + 1) * d];
                for j in 0..d {
                    next_v[j] += scale * (row[j] as f64);
                }
            }

            sigma_sq = xv.iter().map(|x| x * x).sum::<f64>();
            let norm = normalize(&mut next_v);
            if norm <= 1e-12 || sigma_sq <= 1e-12 {
                sigma_sq = 0.0;
                break;
            }
            let diff: f64 = v
                .iter()
                .zip(&next_v)
                .map(|(a, b)| (a - b).abs())
                .sum();
            v.copy_from_slice(&next_v);
            if diff < 1e-6 {
                break;
            }
        }

        if sigma_sq <= 1e-12 {
            explained.push(0.0);
            continue;
        }

        // Final exact projection p = work * v
        for i in 0..n {
            let row = &work[i * d..(i + 1) * d];
            let mut proj = 0.0f64;
            for j in 0..d {
                proj += (row[j] as f64) * v[j];
            }
            xv[i] = proj;
            out[i * k + comp] = proj as f32;
        }
        let exact_var: f64 = xv.iter().map(|x| x * x).sum();
        explained.push(((exact_var / total_var) as f32).clamp(0.0, 1.0));

        // Deflate work in-place: work -= xv * v^T
        for i in 0..n {
            let p = xv[i];
            if p == 0.0 {
                continue;
            }
            let row = &mut work[i * d..(i + 1) * d];
            for j in 0..d {
                row[j] = ((row[j] as f64) - p * v[j]) as f32;
            }
        }
    }

    (out, explained)
}

fn normalize(v: &mut [f64]) -> f64 {
    let norm = v.iter().map(|x| x * x).sum::<f64>().sqrt();
    if norm > 1e-12 {
        for x in v.iter_mut() {
            *x /= norm;
        }
    }
    norm
}

/// Lightweight pure-Rust UMAP layout initialized from PCA coordinates:
/// builds exact k-NN fuzzy simplicial graph on (optionally PCA-pre-reduced) vectors,
/// and optimizes 2D/3D layout with attractive/repulsive SGD forces.
fn compute_umap_from_init(
    centered: &[f32],
    n: usize,
    d: usize,
    out_dims: usize,
    init: &[[f32; 3]],
) -> Vec<[f32; 3]> {
    if n <= 2 {
        return init.to_vec();
    }

    let k = (n - 1).min(15);
    let mut pos: Vec<[f64; 3]> = init
        .iter()
        .map(|c| [c[0] as f64, c[1] as f64, c[2] as f64])
        .collect();

    // Scale initial coordinates to [-5, 5] for numerical stability
    let max_abs = pos
        .iter()
        .flat_map(|p| p[..out_dims].iter())
        .map(|v| v.abs())
        .fold(0.0f64, f64::max)
        .max(1e-6);
    for p in &mut pos {
        for c in 0..out_dims {
            p[c] = (p[c] / max_abs) * 5.0;
        }
    }

    // Build k-NN fuzzy graph weights
    let mut directed_edges: Vec<(usize, usize, f64)> = Vec::with_capacity(n * k);
    let mut dists = Vec::with_capacity(n);

    for i in 0..n {
        dists.clear();
        let row_i = &centered[i * d..(i + 1) * d];
        for j in 0..n {
            if i == j {
                continue;
            }
            let row_j = &centered[j * d..(j + 1) * d];
            let mut sq = 0.0f64;
            for col in 0..d {
                let diff = (row_i[col] as f64) - (row_j[col] as f64);
                sq += diff * diff;
            }
            dists.push((j, sq.sqrt()));
        }
        dists.sort_by(|a, b| a.1.partial_cmp(&b.1).unwrap_or(std::cmp::Ordering::Equal));
        let rho = dists.first().map(|x| x.1).unwrap_or(0.0);
        let kth = dists.get(k - 1).map(|x| x.1).unwrap_or(rho + 1.0);
        let sigma = ((kth - rho) / 2.0).max(1e-4);

        for &(nbr, dist) in dists.iter().take(k) {
            let w = (-((dist - rho).max(0.0)) / sigma).exp().clamp(0.01, 1.0);
            directed_edges.push((i, nbr, w));
        }
    }

    // Attractive / repulsive optimization epochs
    let epochs = 90usize;
    let a = 1.577f64;
    let b = 0.895f64;
    let mut rng_state: u64 = 0x9E37_79B9_7F4A_7C15;

    for epoch in 0..epochs {
        let lr = 0.85 * (1.0 - (epoch as f64) / (epochs as f64));
        for &(i, j, weight) in &directed_edges {
            if (epoch as f64 + weight) < 0.0 {
                continue;
            }
            let mut dist_sq = 0.0f64;
            let mut delta = [0.0f64; 3];
            for c in 0..out_dims {
                delta[c] = pos[i][c] - pos[j][c];
                dist_sq += delta[c] * delta[c];
            }
            let dist_sq = dist_sq.max(1e-6);
            let grad_coeff = (-2.0 * a * b * dist_sq.powf(b - 1.0)) / (1.0 + a * dist_sq.powf(b));
            let step = (lr * weight * grad_coeff).clamp(-4.0, 4.0);
            for c in 0..out_dims {
                let d_val = step * delta[c];
                pos[i][c] += d_val;
                pos[j][c] -= d_val;
            }

            // Negative samples
            for _ in 0..3 {
                rng_state = rng_state.wrapping_mul(6364136223846793005).wrapping_add(1);
                let neg = ((rng_state >> 32) as usize) % n;
                if neg == i {
                    continue;
                }
                let mut n_sq = 0.0f64;
                let mut nd = [0.0f64; 3];
                for c in 0..out_dims {
                    nd[c] = pos[i][c] - pos[neg][c];
                    n_sq += nd[c] * nd[c];
                }
                let n_sq = n_sq.max(1e-6);
                let rep = (2.0 * b) / ((0.001 + n_sq) * (1.0 + a * n_sq.powf(b)));
                let r_step = (lr * rep * 0.5).clamp(-4.0, 4.0);
                for c in 0..out_dims {
                    pos[i][c] += r_step * nd[c];
                }
            }
        }
    }

    pos.into_iter()
        .map(|p| {
            [
                if p[0].is_finite() { p[0] as f32 } else { 0.0 },
                if p[1].is_finite() { p[1] as f32 } else { 0.0 },
                if out_dims == 3 && p[2].is_finite() {
                    p[2] as f32
                } else {
                    0.0
                },
            ]
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn pca_and_umap_produce_finite_separated_coordinates() {
        let vectors = vec![
            vec![10.0, 0.0, 0.0, 0.0],
            vec![10.2, 0.1, 0.0, 0.0],
            vec![9.8, -0.1, 0.1, 0.0],
            vec![-10.0, 0.0, 0.0, 0.0],
            vec![-10.2, -0.1, 0.0, 0.0],
            vec![-9.9, 0.1, -0.1, 0.0],
        ];

        let pca_2d = compute_projection(&vectors, ProjectionMethod::Pca, 2).expect("pca 2d");
        assert_eq!(pca_2d.coords.len(), 6);
        assert_eq!(pca_2d.dims, 2);
        for c in &pca_2d.coords {
            assert!(c[0].is_finite() && c[1].is_finite());
        }
        assert!((pca_2d.coords[0][0] - pca_2d.coords[3][0]).abs() > 5.0);

        let umap_3d = compute_projection(&vectors, ProjectionMethod::Umap, 3).expect("umap 3d");
        assert_eq!(umap_3d.coords.len(), 6);
        assert_eq!(umap_3d.dims, 3);
        for c in &umap_3d.coords {
            assert!(c[0].is_finite() && c[1].is_finite() && c[2].is_finite());
        }
    }

    #[test]
    fn high_dim_umap_uses_pca_pre_reduction_cleanly() {
        let mut vectors = Vec::with_capacity(40);
        for i in 0..40 {
            let mut v = vec![0.0f32; 128];
            let cluster = if i < 20 { 1.0 } else { -1.0 };
            v[0] = cluster * 5.0 + (i as f32) * 0.01;
            v[1] = cluster * 3.0;
            v[i % 128] += 0.5;
            vectors.push(v);
        }
        let umap_3d = compute_projection(&vectors, ProjectionMethod::Umap, 3).expect("high-dim umap");
        assert_eq!(umap_3d.coords.len(), 40);
        for c in &umap_3d.coords {
            assert!(c[0].is_finite() && c[1].is_finite() && c[2].is_finite());
        }
    }

    #[test]
    fn projection_handles_empty_and_single_point_safely() {
        let empty = compute_projection(&[], ProjectionMethod::Pca, 3).expect("empty");
        assert!(empty.coords.is_empty());

        let single =
            compute_projection(&[vec![1.0, 2.0, 3.0]], ProjectionMethod::Umap, 2).expect("one");
        assert_eq!(single.coords.len(), 1);
        assert_eq!(single.coords[0], [0.0, 0.0, 0.0]);
    }
}
