/** vite.config.ts: where the Legacy project of public/data/legacy.json is, null without the file */
declare module "virtual:local-start" {
  const start: { lat: number; lng: number } | null;
  export default start;
}
