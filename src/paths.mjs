// Pages live at different depths (/ and /teambuilder/). Each page declares
// <meta name="site-root"> so shared code can reach files in public/.
export function siteUrl(path) {
  const root =
    globalThis.document?.querySelector('meta[name="site-root"]')?.content || "./";
  return root + path;
}
