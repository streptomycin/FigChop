/// <reference types="vite/client" />

declare module '*?raw' {
  const src: string;
  export default src;
}

declare module '*?worker&inline' {
  const workerConstructor: {
    new (): Worker;
  };
  export default workerConstructor;
}
