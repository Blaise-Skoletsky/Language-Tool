/// <reference types="vite/client" />
declare module 'espeak-ng' {
  const load: (opts: { arguments: string[]; locateFile?: (name: string) => string }) => Promise<{ FS: { readFile(name: string, opts: { encoding: 'utf8' }): string } }>;
  export default load;
}
