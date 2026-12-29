interface T3Thread { readonly environmentId: string; readonly threadId: string }
interface T3ListedThread extends T3Thread { readonly title: string; readonly parent: string | null; readonly folder: string | null; readonly projectFolder: string | null; readonly device: string; readonly activeAt: string; readonly createdAt: string; readonly project: string }
interface T3Context { readonly theme: { readonly appearance: "light" | "dark"; readonly variables: Readonly<Record<string, string>> }; readonly language: string; readonly phone?: boolean }
/** What a t3-forge mod's page gets. */
declare const t3: {
  call(name: string, input?: unknown): Promise<any>;
  on(topic: string, watch: (value: any) => void): () => void;
  onContext(watch: (context: T3Context) => void): () => void;
  open(place: "page" | "panel" | "modal"): Promise<void>;
  openLink(url: string): Promise<void>;
  pictures(pictures: readonly { readonly src: string; readonly name: string }[], index?: number): Promise<void>;
  threads: { list(): Promise<T3ListedThread[]>; open(thread: T3Thread): Promise<void> };
  readonly language: string;
};
