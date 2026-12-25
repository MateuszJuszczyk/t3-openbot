/** Bots in T3 Code's own threads need t3-forge to put them into T3 Code's `@` list. Until it can, the switch isn't there. */
export const useBotsInThreads = () => ({ available: false, enabled: false, untouched: false, setEnabled: (_next: boolean) => undefined });
export const OpenBotThreadLink = () => null;
