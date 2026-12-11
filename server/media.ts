export const inlineImageLimit = 200_000;

export function inlineImage(sql: string) {
  return `CASE WHEN ${sql} IS NOT NULL AND octet_length(${sql}) <= ${inlineImageLimit} THEN ${sql} ELSE '' END`;
}
