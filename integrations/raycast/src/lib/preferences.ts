import { getPreferenceValues } from "@raycast/api";

/** The Yogurt key in the extension's preferences: the key of the app added for Raycast in Yogurt, when Yogurt asks for one. */
export function yogurtKey(): string | undefined {
  return getPreferenceValues<{ key?: string }>().key;
}
