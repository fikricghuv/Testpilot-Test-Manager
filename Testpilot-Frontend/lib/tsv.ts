/** Builds a tab-separated block that pastes into Excel/Sheets as columns, not one blob. */
export function toTsv(
  headers: string[],
  rows: Array<Array<string | number>>,
  options?: { multiline?: boolean }
): string {
  const escape = (value: string | number) => {
    const str = String(value);
    if (options?.multiline) {
      if (/[\r\n\t"]/.test(str)) {
        return `"${str.replace(/\r\n|\r/g, "\n").replace(/"/g, '""')}"`;
      }
      return str;
    }
    return str.replace(/\r\n|\r|\n/g, " ").replace(/\t/g, " ");
  };
  return [headers, ...rows].map((row) => row.map(escape).join("\t")).join("\n");
}
