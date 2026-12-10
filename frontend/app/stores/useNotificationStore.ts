import { create } from "zustand";

export type NotificationKind = "success" | "error" | "info";

export interface AppNotification {
  id: string;
  kind: NotificationKind;
  title: string;
  description?: string;
  createdAt: number;
  read: boolean;
}

const MAX_NOTIFICATIONS = 200;

interface NotificationState {
  items: AppNotification[];
  drawerOpen: boolean;
  focusedId: string | null;
  add: (
    item: Omit<AppNotification, "id" | "createdAt" | "read"> & { id?: string },
  ) => string;
  setDrawerOpen: (open: boolean) => void;
  openCenter: (focusId?: string) => void;
  markRead: (id: string) => void;
  markAllRead: () => void;
  remove: (id: string) => void;
  clearAll: () => void;
}

export const useNotificationStore = create<NotificationState>((set) => ({
  items: [],
  drawerOpen: false,
  focusedId: null,

  add: (item) => {
    const id =
      item.id ?? `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    const entry: AppNotification = {
      id,
      kind: item.kind,
      title: item.title,
      description: item.description,
      createdAt: Date.now(),
      read: false,
    };
    set((state) => ({
      items: [entry, ...state.items].slice(0, MAX_NOTIFICATIONS),
    }));
    return id;
  },

  setDrawerOpen: (drawerOpen) =>
    set((state) => ({
      drawerOpen,
      focusedId: drawerOpen ? state.focusedId : null,
      items: drawerOpen
        ? state.items.map((n) => (n.read ? n : { ...n, read: true }))
        : state.items,
    })),

  openCenter: (focusId) =>
    set((state) => ({
      drawerOpen: true,
      focusedId: focusId ?? null,
      items: state.items.map((n) => (n.read ? n : { ...n, read: true })),
    })),

  markRead: (id) =>
    set((state) => ({
      items: state.items.map((n) => (n.id === id ? { ...n, read: true } : n)),
    })),

  markAllRead: () =>
    set((state) => ({
      items: state.items.map((n) => ({ ...n, read: true })),
    })),

  remove: (id) =>
    set((state) => ({
      items: state.items.filter((n) => n.id !== id),
      focusedId: state.focusedId === id ? null : state.focusedId,
    })),

  clearAll: () => set({ items: [], focusedId: null }),
}));
