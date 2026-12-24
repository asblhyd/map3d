/** vite.config.ts: where the buildings of local/buildings.json are (dev server), else null */
declare module "virtual:local-start" {
  const start: { lat: number; lng: number } | null;
  export default start;
}
