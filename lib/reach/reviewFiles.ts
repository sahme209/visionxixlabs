/**
 * How a change review reads one file at one commit. The GitHub readers fetch the contents API themselves;
 * V19 Code (Forgejo) repositories pass their own reader so the same reviews run on them. `text: null`
 * means the file is not there at that commit; `error` means V19 could not read it (the review says
 * "not checked", never guesses).
 */
export type ReviewFileReader = (path: string, ref: string, limit: number) => Promise<{ text: string | null } | { error: string }>;
