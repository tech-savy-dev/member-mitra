import '@testing-library/jest-dom';

// JSDOM 25 ships Blob / File but omits the async readers (`.text()`,
// `.arrayBuffer()`) that Chrome / Firefox / Safari all implement. Node 22's
// native Blob has them, so we delegate through a wrapped Node Blob. Keeps
// the library code (parseCsv, parseXlsx) free of test-only fallbacks.
if (typeof Blob !== 'undefined') {
  const proto = Blob.prototype as Blob & {
    text?: () => Promise<string>;
    arrayBuffer?: () => Promise<ArrayBuffer>;
  };

  if (typeof proto.text !== 'function') {
    proto.text = async function text(): Promise<string> {
      const bytes = await blobToBytes(this as Blob);
      return new TextDecoder('utf-8').decode(bytes);
    };
  }

  if (typeof proto.arrayBuffer !== 'function') {
    proto.arrayBuffer = async function arrayBuffer(): Promise<ArrayBuffer> {
      const bytes = await blobToBytes(this as Blob);
      // Return a fresh ArrayBuffer slice so callers can transfer / mutate.
      const ab = new ArrayBuffer(bytes.byteLength);
      new Uint8Array(ab).set(bytes);
      return ab;
    };
  }
}

// JSDOM Blob stores parts internally; the public surface only exposes
// `.size` and `.stream()`. We reconstruct the bytes via FileReader, which
// JSDOM does implement (synchronously enough for the tests' purposes).
async function blobToBytes(blob: Blob): Promise<Uint8Array> {
  return await new Promise<Uint8Array>((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(reader.error ?? new Error('FileReader failed'));
    reader.onload = () => {
      const result = reader.result;
      if (result instanceof ArrayBuffer) {
        resolve(new Uint8Array(result));
      } else {
        reject(new Error('FileReader returned non-ArrayBuffer'));
      }
    };
    reader.readAsArrayBuffer(blob);
  });
}
