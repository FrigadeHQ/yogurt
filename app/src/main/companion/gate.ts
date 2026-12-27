/** Whether to start the companion: always, except in fake mode, where only a test that asks for it gets one */
export const companionWanted = (env: Record<string, string | undefined>, fake: boolean): boolean => !fake || env.YOGURT_FAKE_COMPANION === '1'
