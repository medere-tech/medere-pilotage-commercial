/**
 * `next/cache` hors du serveur de Next : rien n'est gardé, chaque test lit sa base. Le cache lui-même est
 * testé dans tests/lectures/lectures-gardees.test.ts.
 */
export const unstable_cache = <T>(lecture: () => Promise<T>) => lecture;
export const revalidateTag = (): void => undefined;
export const updateTag = (): void => undefined;
export const revalidatePath = (): void => undefined;
