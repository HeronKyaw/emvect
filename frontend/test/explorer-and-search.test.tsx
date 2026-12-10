import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import App from "@/App";
import { CreateCollectionModal } from "@/components/explorer/CrudModal";
import { useAppStore } from "@/stores/useAppStore";
import { useTabsStore } from "@/stores/useTabsStore";
import { useTransferStore } from "@/stores/useTransferStore";
import {
  createDefaultMockState,
  type MockBackendState,
  resetAppStores,
  setupTauriMocks,
} from "./mockTauri";

describe("Vector Explorer, Read-Only Guard, Search Playground & Visualizer", () => {
  let state: MockBackendState;

  beforeEach(() => {
    state = createDefaultMockState();
    setupTauriMocks(state);
    resetAppStores({ onboardingCompleted: true });
  });

  it("opens local collection, exercises Search Playground edge cases, presets, and Visualizer 2D/3D + PCA/UMAP", async () => {
    const user = userEvent.setup();
    render(<App />);

    // Explorer Home shows local instance & remote connection
    expect(await screen.findByText("Local Qdrant Dev")).toBeInTheDocument();
    expect(screen.getByText("Prod Pinecone RO")).toBeInTheDocument();

    // Click Local Qdrant Dev to list collections
    await user.click(screen.getByText("Local Qdrant Dev"));
    const colBtn = await screen.findByText("docs_chunks");
    await user.click(colBtn);

    // CollectionHeader & RecordTable load
    await waitFor(() => {
      expect(screen.getByText("rec-1")).toBeInTheDocument();
      expect(screen.getByText("rec-2")).toBeInTheDocument();
    });

    // Switch to Search mode via collection mode switcher
    await user.click(screen.getByRole("tab", { name: /^Search$/i }));

    // Edge case 1: empty query shows validation toast and does not call search_vectors
    await user.click(
      await screen.findByRole("button", { name: /Run Search/i }),
    );
    expect(
      await screen.findByText(/Enter a search query string/i),
    ).toBeInTheDocument();
    expect(state.calls.some((c) => c.cmd === "search_vectors")).toBe(false);

    // Run valid text semantic search
    const queryBox = await screen.findByPlaceholderText(
      /Ask a question|Enter.*query|Search query/i,
    );
    await user.type(queryBox, "architecture separation");
    await user.click(screen.getByRole("button", { name: /Run Search/i }));
    await waitFor(() => {
      expect(state.calls.some((c) => c.cmd === "search_vectors")).toBe(true);
      expect(state.calls.some((c) => c.cmd === "record_search_history")).toBe(
        true,
      );
    });

    // Edge case 2: Switch to Raw Vector mode and enter invalid JSON
    await user.click(screen.getByRole("button", { name: "Raw Vector" }));
    const vecBox = await screen.findByPlaceholderText(/\[0\.021/i);
    await user.type(vecBox, "not-a-vector");
    await user.click(screen.getByRole("button", { name: /Run Search/i }));
    expect(await screen.findByText(/Search failed/i)).toBeInTheDocument();

    // Switch to 2D/3D Visualizer mode via collection mode switcher (PCA/UMAP + 2D/3D)
    await user.click(screen.getByRole("tab", { name: /^2D\/3D$/i }));
    await waitFor(() => {
      expect(
        state.calls.some((c) => c.cmd === "compute_embedding_projection"),
      ).toBe(true);
    });
    expect(
      screen.getByText(/Projects high-dimensional embeddings into 2D\/3D space/i),
    ).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: /What is this for\?/i }));
    expect(screen.getByText("Why use 2D/3D?")).toBeInTheDocument();
    expect(screen.getByText("PCA vs. UMAP")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: /Hide Guide/i }));

    // Switch to UMAP & 3D
    await user.click(await screen.findByRole("button", { name: /^UMAP$/i }));
    await user.click(await screen.findByRole("button", { name: /^3D$/i }));
    await waitFor(() => {
      expect(
        state.calls.some(
          (c) =>
            c.cmd === "compute_embedding_projection" &&
            c.args.method === "umap" &&
            c.args.dims === 3,
        ),
      ).toBe(true);
    });

    // Switch back to Records mode and verify records remain visible
    await user.click(screen.getByRole("tab", { name: /^Records$/i }));
    await waitFor(() => {
      expect(screen.getByText("rec-1")).toBeInTheDocument();
      expect(screen.getByText("rec-2")).toBeInTheDocument();
    });
  });

  it("opens collection modals (Add Data dropdown, Export, Indexes, Migrate)", async () => {
    const user = userEvent.setup();
    render(<App />);

    await user.click(await screen.findByText("Local Qdrant Dev"));
    await user.click(await screen.findByText("docs_chunks"));
    await waitFor(() => {
      expect(screen.getByText("rec-1")).toBeInTheDocument();
    });

    // Add Data -> Add Single Record modal
    await user.click(screen.getByRole("button", { name: /Add Data/i }));
    await user.click(
      screen.getByRole("menuitem", { name: /Add Single Record/i }),
    );
    expect(await screen.findByRole("dialog")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: /Cancel/i }));

    // Add Data -> Ingest Documents modal
    await user.click(screen.getByRole("button", { name: /Add Data/i }));
    await user.click(
      screen.getByRole("menuitem", { name: /Ingest Documents/i }),
    );
    expect(
      await screen.findByText(/Ingest Documents · docs_chunks/i),
    ).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: /Close modal/i }));

    // Export modal
    await user.click(screen.getByRole("button", { name: /^Export$/i }));
    expect(
      await screen.findByText(/Export Records · docs_chunks/i),
    ).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: /Close modal/i }));

    // More menu -> Indexes modal (Qdrant)
    await user.click(screen.getByTitle("Collection actions"));
    await user.click(screen.getByRole("menuitem", { name: /Manage Indexes/i }));
    await waitFor(() => {
      expect(
        state.calls.some((c) => c.cmd === "list_collection_indexes"),
      ).toBe(true);
    });
    await user.click(screen.getByRole("button", { name: /Close modal/i }));

    // More menu -> Migrate modal
    await user.click(screen.getByTitle("Collection actions"));
    await user.click(
      screen.getByRole("menuitem", { name: /Migrate Collection/i }),
    );
    expect(await screen.findByRole("dialog")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: /Close modal/i }));
  });

  it("enforces Read-Only badge and disables destructive write buttons on read-only remote connections", async () => {
    const user = userEvent.setup();
    render(<App />);

    await user.click(await screen.findByText("Prod Pinecone RO"));
    const colBtn = await screen.findByText("prod_kb");
    await user.click(colBtn);

    await waitFor(() => {
      expect(screen.getByText("prod-1")).toBeInTheDocument();
    });
    expect(screen.getAllByText("Read-Only").length).toBeGreaterThan(0);
    expect(screen.getByRole("button", { name: /Add Data/i })).toBeDisabled();

    await user.click(screen.getByTitle("Collection actions"));
    expect(
      screen.getByRole("menuitem", { name: /Delete Collection/i }),
    ).toBeDisabled();
  });

  it("opens Remote Connection modal, tests connection, and saves a new remote connection", async () => {
    const user = userEvent.setup();
    render(<App />);

    const addBtn = await screen.findByRole("button", {
      name: /Add Connection/i,
    });
    await user.click(addBtn);

    const dialog = await screen.findByRole("dialog");
    const nameInput = within(dialog).getByPlaceholderText(
      "e.g. Prod Pinecone US-East",
    );
    await user.type(nameInput, "Staging Weaviate");

    const urlInput = within(dialog).getByPlaceholderText(/https:\/\//i);
    await user.type(urlInput, "https://staging.weaviate.network");

    await user.click(
      within(dialog).getByRole("button", { name: /Test Connection/i }),
    );
    await waitFor(() => {
      expect(state.calls.some((c) => c.cmd === "test_connection")).toBe(true);
    });

    await user.click(
      within(dialog).getByRole("button", { name: /Add Connection/i }),
    );

    await waitFor(() => {
      expect(
        state.calls.some((c) => c.cmd === "create_remote_connection"),
      ).toBe(true);
    });
  });

  it("asks for confirmation before deleting a remote vector database connection", async () => {
    const user = userEvent.setup();
    render(<App />);

    expect(await screen.findByText("Prod Pinecone RO")).toBeInTheDocument();

    // Clicking the trash icon opens confirmation dialog without deleting yet
    await user.click(screen.getByTitle("Delete Remote Connection"));
    const dialog = await screen.findByRole("dialog");
    expect(
      within(dialog).getByText(/Delete Remote Connection/i),
    ).toBeInTheDocument();
    expect(within(dialog).getByText(/Prod Pinecone RO/i)).toBeInTheDocument();
    expect(
      state.calls.some((c) => c.cmd === "delete_remote_connection"),
    ).toBe(false);

    // Cancelling keeps the remote connection intact
    await user.click(within(dialog).getByRole("button", { name: /Cancel/i }));
    expect(screen.getByText("Prod Pinecone RO")).toBeInTheDocument();
    expect(
      state.calls.some((c) => c.cmd === "delete_remote_connection"),
    ).toBe(false);

    // Confirming deletes the remote connection
    await user.click(screen.getByTitle("Delete Remote Connection"));
    const confirmDialog = await screen.findByRole("dialog");
    await user.click(
      within(confirmDialog).getByRole("button", {
        name: /Delete Connection/i,
      }),
    );

    await waitFor(() => {
      expect(
        state.calls.some((c) => c.cmd === "delete_remote_connection"),
      ).toBe(true);
    });
    await waitFor(() => {
      expect(screen.queryByText("Prod Pinecone RO")).not.toBeInTheDocument();
    });
  });

  it("supports Ctrl+B and titlebar sidebar toggle, plus keyboard & double-click width resize", async () => {
    const user = userEvent.setup();
    render(<App />);

    // Sidebar is visible initially
    const nav = await screen.findByRole("complementary", {
      name: /Primary Navigation/i,
    });
    expect(nav).toHaveStyle({ width: "192px" });

    // Resize via keyboard on separator handle
    const handle = screen.getByRole("separator", { name: /Resize sidebar/i });
    fireEvent.keyDown(handle, { key: "ArrowRight" });
    expect(useAppStore.getState().sidebarWidth).toBe(200);
    expect(nav).toHaveStyle({ width: "200px" });

    // Double-click resets to 192px
    fireEvent.doubleClick(handle);
    expect(useAppStore.getState().sidebarWidth).toBe(192);

    // Ctrl+B collapses the sidebar into an icon-only rail (52px)
    fireEvent.keyDown(window, { key: "b", ctrlKey: true });
    expect(nav).toHaveAttribute("data-collapsed", "true");
    expect(nav).toHaveStyle({ width: "52px" });
    expect(
      within(nav).getByRole("button", { name: /^Explorer$/i }),
    ).toBeInTheDocument();

    // Titlebar toggle button expands it back
    await user.click(screen.getByRole("button", { name: /Toggle Sidebar/i }));
    expect(nav).toHaveAttribute("data-collapsed", "false");
    expect(nav).toHaveStyle({ width: "192px" });
  });

  it("auto-refreshes collection records after import and displays active transfer progress in StatusBar", async () => {
    const user = userEvent.setup();
    render(<App />);

    await user.click(await screen.findByText("Local Qdrant Dev"));
    await user.click(await screen.findByText("docs_chunks"));
    await waitFor(() => {
      expect(screen.getByText("rec-1")).toBeInTheDocument();
    });

    const browseCountBefore = state.calls.filter(
      (c) => c.cmd === "browse_records",
    ).length;

    // Open Add Data -> Import File and run an import
    await user.click(screen.getByRole("button", { name: /Add Data/i }));
    await user.click(screen.getByRole("menuitem", { name: /Import File/i }));
    const dialog = await screen.findByRole("dialog");
    const pathInput = within(dialog).getByPlaceholderText(/records\.jsonl/i);
    await user.type(pathInput, "C:\\data\\records.jsonl");
    await user.click(
      within(dialog).getByRole("button", { name: /Start Import/i }),
    );

    // Verify collection automatically re-fetches browse_records without navigating away
    await waitFor(() => {
      const browseCountAfter = state.calls.filter(
        (c) => c.cmd === "browse_records",
      ).length;
      expect(browseCountAfter).toBeGreaterThan(browseCountBefore);
    });

    // Verify top-bar Background Activity button & popover display active transfer progress
    useTransferStore.getState().startJob({
      kind: "documents",
      connectionKey: "local:inst-qdrant-1",
      target: { kind: "local_instance", instance_id: "inst-qdrant-1" },
      collection: "docs_chunks",
      readOnly: false,
    });
    useTransferStore.getState().updateProgress({
      kind: "documents",
      processed: 5,
      total: 10,
      message: "Embedding chunk batch 1/2",
    });

    const activityBtn = await screen.findByRole("button", {
      name: /Background Activity/i,
    });
    expect(activityBtn).toHaveTextContent("1");
    await user.click(activityBtn);
    const activityPopover = await screen.findByRole("dialog", {
      name: /Background Activity/i,
    });
    expect(
      within(activityPopover).getByText(/Ingesting docs_chunks/i),
    ).toBeInTheDocument();
    expect(
      within(activityPopover).getByText(/Embedding chunk batch 1\/2/i),
    ).toBeInTheDocument();

    // Reopen dialog from Background Activity and minimize again -> toast must only appear once
    await user.click(
      within(activityPopover).getByRole("button", { name: /Open Dialog/i }),
    );
    const reopenedDialog = await screen.findByRole("dialog");
    await user.click(
      within(reopenedDialog).getByRole("button", { name: /Run in Background/i }),
    );
    await waitFor(() => {
      expect(screen.getAllByText(/Running in background/i)).toHaveLength(1);
    });
    useTransferStore.getState().clearJob();
  });
});

describe("CreateCollectionModal guidance & presets", () => {
  let state: MockBackendState;

  beforeEach(() => {
    state = createDefaultMockState();
    setupTauriMocks(state);
    resetAppStores({ onboardingCompleted: true });
  });

  it("falls back to 384d + Cosine, supports preset chips, metric switching, and quick guide", async () => {
    const user = userEvent.setup();
    const onCreated = vi.fn();
    const onOpenChange = vi.fn();

    render(
      <CreateCollectionModal
        open={true}
        onOpenChange={onOpenChange}
        target={{ kind: "local_instance", instance_id: "inst-qdrant-1" }}
        engineType="qdrant"
        onCreated={onCreated}
      />,
    );

    const dimsInput = screen.getByLabelText("Dimensions") as HTMLInputElement;
    expect(dimsInput.value).toBe("384");
    expect(
      screen.getByText(/Measures the angle between vectors regardless of length/i),
    ).toBeInTheDocument();

    // Pick 1536 preset chip (no model-name clutter in main form)
    await user.click(screen.getByRole("button", { name: "1536" }));
    expect(dimsInput.value).toBe("1536");
    expect(screen.queryByText(/text-embedding-3-small/i)).not.toBeInTheDocument();

    // Switch metric to Dot Product and verify inline explanation updates
    await user.click(screen.getByRole("radio", { name: /Dot Product/i }));
    expect(
      screen.getByText(/Fastest equivalent to Cosine when vectors are unit-normalized/i),
    ).toBeInTheDocument();

    // Toggle collapsible Quick Guide — model examples live inside the guide
    const guideBtn = screen.getByRole("button", {
      name: /Guide: What should I pick\?/i,
    });
    expect(guideBtn).toHaveAttribute("aria-expanded", "false");
    await user.click(guideBtn);
    expect(guideBtn).toHaveAttribute("aria-expanded", "true");
    expect(
      screen.getByText(/1\. Dimensions = your embedding model/i),
    ).toBeInTheDocument();
    expect(screen.getByText(/text-embedding-3-small/i)).toBeInTheDocument();

    // Fill name and submit
    await user.type(screen.getByLabelText("Collection Name"), "kb_openai");
    await user.click(screen.getByRole("button", { name: /^Create Collection$/i }));

    await waitFor(() => {
      const call = state.calls.find((c) => c.cmd === "create_collection");
      expect(call).toBeDefined();
      expect(call?.args.request).toMatchObject({
        name: "kb_openai",
        dimensions: 1536,
        distance_metric: "dot",
      });
    });
    expect(onCreated).toHaveBeenCalledWith("kb_openai");
  });

  it("pre-fills dimensions from default Embedding Profile and shows dynamic-dimension hint for Chroma", async () => {
    const user = userEvent.setup();
    useTabsStore.setState({
      embeddingProfiles: [
        {
          id: "prof-openai",
          name: "OpenAI Small",
          provider: "openai_compatible",
          model_name: "text-embedding-3-small",
          base_url: "https://api.openai.com/v1",
          dimensions: 1536,
          secret_ref: "sec-1",
        },
        {
          id: "prof-nomic",
          name: "Ollama Nomic",
          provider: "ollama",
          model_name: "nomic-embed-text",
          base_url: "http://127.0.0.1:11434",
          dimensions: 768,
          secret_ref: null,
        },
      ],
    });
    useAppStore.getState().updatePreferences({
      defaultEmbeddingProfileId: "prof-openai",
    });

    render(
      <CreateCollectionModal
        open={true}
        onOpenChange={() => {}}
        target={{ kind: "local_instance", instance_id: "inst-qdrant-1" }}
        engineType="chroma"
        onCreated={() => {}}
      />,
    );

    const dimsInput = screen.getByLabelText("Dimensions") as HTMLInputElement;
    expect(dimsInput.value).toBe("1536");
    const profileSelect = screen.getByLabelText(
      "Match embedding profile",
    ) as HTMLSelectElement;
    expect(profileSelect.value).toBe("prof-openai");
    expect(
      screen.getByText(/infers dimensions automatically from the first inserted vector/i),
    ).toBeInTheDocument();

    // Selecting another saved embedding profile updates dimensions
    await user.selectOptions(profileSelect, "prof-nomic");
    expect(dimsInput.value).toBe("768");
    expect(profileSelect.value).toBe("prof-nomic");
  });

  it("skips list_collections when opening Logs and reuses cached collections on subsequent visits", async () => {
    const user = userEvent.setup();
    render(<App />);

    // Explorer Home renders the running local instance
    expect(await screen.findByText("Local Qdrant Dev")).toBeInTheDocument();

    // Open Logs directly from the connection card
    await user.click(screen.getByTitle("Open Logs"));
    expect(
      await screen.findByText(/Live Logs: Local Qdrant Dev/i),
    ).toBeInTheDocument();

    // Opening Logs must NOT call list_collections
    expect(state.calls.filter((c) => c.cmd === "list_collections")).toHaveLength(
      0,
    );

    // Return from Logs to the DB Overview page -> fetches list_collections once
    await user.click(
      screen.getByRole("button", { name: /^Local Qdrant Dev$/i }),
    );
    expect(await screen.findByText("docs_chunks")).toBeInTheDocument();
    expect(state.calls.filter((c) => c.cmd === "list_collections")).toHaveLength(
      1,
    );

    // Go back to Connections and re-enter Local Qdrant Dev -> reuses cache (still 1 call)
    await user.click(screen.getByRole("button", { name: /^Connections$/i }));
    await user.click(await screen.findByText("Local Qdrant Dev"));
    expect(await screen.findByText("docs_chunks")).toBeInTheDocument();
    expect(state.calls.filter((c) => c.cmd === "list_collections")).toHaveLength(
      1,
    );

    // Explicit Refresh button forces a fresh list_collections call
    await user.click(screen.getByTitle("Refresh Collections"));
    await waitFor(() => {
      expect(
        state.calls.filter((c) => c.cmd === "list_collections"),
      ).toHaveLength(2);
    });
  });

  it("fetches list_collections lazily when leaving Logs tab for an uncached connection", async () => {
    const user = userEvent.setup();
    render(<App />);

    expect(await screen.findByText("Local Qdrant Dev")).toBeInTheDocument();

    // Jump straight into Logs
    await user.click(screen.getByTitle("Open Logs"));
    expect(
      await screen.findByText(/Live Logs: Local Qdrant Dev/i),
    ).toBeInTheDocument();
    expect(state.calls.filter((c) => c.cmd === "list_collections")).toHaveLength(
      0,
    );

    // Clear active tab (simulating navigating back from Logs to the connection's collection view)
    useTabsStore.getState().setActiveTabId(null);

    expect(await screen.findByText("docs_chunks")).toBeInTheDocument();
    expect(state.calls.filter((c) => c.cmd === "list_collections")).toHaveLength(
      1,
    );
  });
});
