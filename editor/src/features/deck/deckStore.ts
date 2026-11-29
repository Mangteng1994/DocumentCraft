import { setDocumentDirectory } from "../../editor/assets";
import { parentDirectory } from "../../paths";
import { create } from "zustand";
import {
  createDeck,
  createDeckPage,
  refitFrame,
  pageSize,
  newDeckId,
  type DeckDocument,
  type DeckElement,
  type DeckPage,
  type SlideSize,
} from "./deckModel";
import { createDeckFile, readDeckFile, writeDeckFile, type DeckFileState } from "./deckFile";

/** 撤销栈上限，够覆盖一次整册调整而不会无限占内存。 */
const HISTORY_LIMIT = 60;

interface DeckStore {
  file: DeckFileState | null;
  loading: boolean;
  error: string;
  saving: boolean;
  dirty: boolean;
  activePageId: string | null;
  past: DeckDocument[];
  future: DeckDocument[];
  open: (path: string) => Promise<void>;
  create: (directory: string, title: string) => Promise<void>;
  close: () => void;
  save: () => Promise<void>;
  setActivePage: (pageId: string) => void;
  /** 带撤销记录的修改：传入对整册副本做改动的函数。 */
  update: (mutator: (deck: DeckDocument) => void) => void;
  undo: () => void;
  redo: () => void;
  addPage: (afterPageId?: string) => void;
  duplicatePage: (pageId: string) => void;
  deletePage: (pageId: string) => void;
  movePage: (pageId: string, targetIndex: number) => void;
  updatePage: (pageId: string, patch: Partial<Pick<DeckPage, "title" | "note" | "speakerNotes" | "ai">>) => void;
  addElement: (pageId: string, element: DeckElement) => void;
  updateElement: (pageId: string, elementId: string, patch: Partial<DeckElement>) => void;
  removeElement: (pageId: string, elementId: string) => void;
  /** 页面尺寸变化时按两轴比例整体换算所有已落位的元素。 */
  resizePages: (size: SlideSize) => void;
}

function cloneDeck(deck: DeckDocument): DeckDocument {
  return structuredClone(deck);
}

/** 页面集合里按标识找页，找不到时返回 null。 */
export function findPage(deck: DeckDocument | null, pageId: string | null): DeckPage | null {
  if (!deck || !pageId) {
    return null;
  }
  return deck.pages.find((page) => page.id === pageId) ?? null;
}

export const useDeckStore = create<DeckStore>()((set, get) => {
  /** 记一步历史并替换整册内容。 */
  const commit = (next: DeckDocument) => {
    const file = get().file;
    if (!file) {
      return;
    }
    const past = [...get().past, file.deck].slice(-HISTORY_LIMIT);
    set({ file: { ...file, deck: next }, past, future: [], dirty: true });
  };

  return {
    file: null,
    loading: false,
    error: "",
    saving: false,
    dirty: false,
    activePageId: null,
    past: [],
    future: [],
    open: async (path) => {
      set({ loading: true, error: "" });
      try {
        const file = await readDeckFile(path);
        // 草稿里的图片按相对路径引用，先把文档目录指到草稿所在文件夹，
        // 画布才能把路径还原成可显示的本地文件。
        setDocumentDirectory(parentDirectory(file.path));
        set({
          file,
          loading: false,
          dirty: false,
          past: [],
          future: [],
          activePageId: file.deck.pages[0]?.id ?? null,
        });
      } catch (reason) {
        const message = reason instanceof Error ? reason.message : String(reason);
        set({ file: null, loading: false, error: message });
      }
    },
    create: async (directory, title) => {
      set({ loading: true, error: "" });
      try {
        const deck = createDeck(title);
        const file = await createDeckFile(directory, deck);
        setDocumentDirectory(parentDirectory(file.path));
        set({
          file,
          loading: false,
          dirty: false,
          past: [],
          future: [],
          activePageId: deck.pages[0]?.id ?? null,
        });
      } catch (reason) {
        const message = reason instanceof Error ? reason.message : String(reason);
        set({ file: null, loading: false, error: message });
      }
    },
    close: () => set({ file: null, dirty: false, past: [], future: [], activePageId: null, error: "" }),
    save: async () => {
      const file = get().file;
      if (!file || get().saving) {
        return;
      }
      set({ saving: true, error: "" });
      try {
        const saved = await writeDeckFile(file, get().file?.deck ?? file.deck);
        set({ file: saved, saving: false, dirty: false });
      } catch (reason) {
        const message = reason instanceof Error ? reason.message : String(reason);
        set({ saving: false, error: message });
      }
    },
    setActivePage: (pageId) => set({ activePageId: pageId }),
    update: (mutator) => {
      const file = get().file;
      if (!file) {
        return;
      }
      const next = cloneDeck(file.deck);
      mutator(next);
      commit(next);
    },
    undo: () => {
      const file = get().file;
      const past = get().past;
      if (!file || past.length === 0) {
        return;
      }
      const previous = past[past.length - 1];
      set({
        file: { ...file, deck: previous },
        past: past.slice(0, -1),
        future: [file.deck, ...get().future].slice(0, HISTORY_LIMIT),
        dirty: true,
        activePageId: findPage(previous, get().activePageId) ? get().activePageId : previous.pages[0]?.id ?? null,
      });
    },
    redo: () => {
      const file = get().file;
      const future = get().future;
      if (!file || future.length === 0) {
        return;
      }
      const next = future[0];
      set({
        file: { ...file, deck: next },
        past: [...get().past, file.deck].slice(-HISTORY_LIMIT),
        future: future.slice(1),
        dirty: true,
        activePageId: findPage(next, get().activePageId) ? get().activePageId : next.pages[0]?.id ?? null,
      });
    },
    addPage: (afterPageId) => {
      const page = createDeckPage();
      get().update((deck) => {
        const index = afterPageId ? deck.pages.findIndex((item) => item.id === afterPageId) : deck.pages.length - 1;
        deck.pages.splice(index + 1, 0, page);
      });
      set({ activePageId: page.id });
    },
    duplicatePage: (pageId) => {
      const source = findPage(get().file?.deck ?? null, pageId);
      if (!source) {
        return;
      }
      const copy = structuredClone(source);
      copy.id = newDeckId();
      copy.ai = { ...copy.ai, status: "none", error: "" };
      copy.elements = copy.elements.map((element) => ({ ...structuredClone(element), id: newDeckId() }));
      get().update((deck) => {
        const index = deck.pages.findIndex((item) => item.id === pageId);
        deck.pages.splice(index + 1, 0, copy);
      });
      set({ activePageId: copy.id });
    },
    deletePage: (pageId) => {
      const deck = get().file?.deck;
      if (!deck || deck.pages.length <= 1) {
        return;
      }
      get().update((value) => {
        value.pages = value.pages.filter((page) => page.id !== pageId);
      });
      if (get().activePageId === pageId) {
        set({ activePageId: get().file?.deck.pages[0]?.id ?? null });
      }
    },
    movePage: (pageId, targetIndex) => {
      get().update((deck) => {
        const from = deck.pages.findIndex((page) => page.id === pageId);
        if (from < 0) {
          return;
        }
        const [page] = deck.pages.splice(from, 1);
        const index = Math.max(0, Math.min(targetIndex, deck.pages.length));
        deck.pages.splice(index, 0, page);
      });
    },
    updatePage: (pageId, patch) => {
      get().update((deck) => {
        const page = deck.pages.find((item) => item.id === pageId);
        if (page) {
          Object.assign(page, patch);
        }
      });
    },
    addElement: (pageId, element) => {
      get().update((deck) => {
        const page = deck.pages.find((item) => item.id === pageId);
        if (page) {
          page.elements.push(element);
        }
      });
    },
    updateElement: (pageId, elementId, patch) => {
      get().update((deck) => {
        const page = deck.pages.find((item) => item.id === pageId);
        const element = page?.elements.find((item) => item.id === elementId);
        if (element) {
          Object.assign(element, patch);
        }
      });
    },
    removeElement: (pageId, elementId) => {
      get().update((deck) => {
        const page = deck.pages.find((item) => item.id === pageId);
        if (page) {
          page.elements = page.elements.filter((item) => item.id !== elementId);
        }
      });
    },
    resizePages: (size) => {
      const file = get().file;
      if (!file) {
        return;
      }
      const from = pageSize(file.deck);
      if (from.cx === size.cx && from.cy === size.cy) {
        return;
      }
      get().update((deck) => {
        for (const page of deck.pages) {
          for (const element of page.elements) {
            if (element.frame) {
              element.frame = refitFrame(element.frame, from, size);
            }
          }
        }
      });
    },
  };
});
