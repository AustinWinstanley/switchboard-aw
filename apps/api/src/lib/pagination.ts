export interface PageParams {
  page: number;
  pageSize: number;
  skip: number;
  take: number;
}

const DEFAULT_PAGE_SIZE = 20;
const MAX_PAGE_SIZE = 100;

/** Invalid values fall back to the defaults. */
export function parsePagination(query: Record<string, unknown>): PageParams {
  const rawPage = Number(query.page ?? 1);
  const rawSize = Number(query.pageSize ?? DEFAULT_PAGE_SIZE);
  const pageSize =
    Number.isInteger(rawSize) && rawSize > 0 ? Math.min(rawSize, MAX_PAGE_SIZE) : DEFAULT_PAGE_SIZE;
  // The row offset has to be a whole number too, which rules out impossibly high pages.
  const isValidPage = rawPage > 0 && Number.isSafeInteger(rawPage * pageSize);
  const page = isValidPage && Number.isInteger(rawPage) ? rawPage : 1;
  return { page, pageSize, skip: (page - 1) * pageSize, take: pageSize };
}
