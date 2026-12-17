/// <reference types="vite/client" />

declare module 'virtual:site-data' {
  import type { SiteData } from '../../src/site/types.ts';
  const data: SiteData;
  export default data;
}
