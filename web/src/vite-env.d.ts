/// <reference types="vite/client" />

interface ImportMetaEnv {
  /** Dev-режим SPA: ID для заголовка X-Stol-Dev-Id. В прод-сборке пусто. */
  readonly VITE_STOL_DEV_ID?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}
