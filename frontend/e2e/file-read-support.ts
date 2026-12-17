import type { Page } from "@playwright/test";

export async function holdNextFileRead(page: Page) {
  const deferredRead = await page.evaluateHandle(() => {
    const read = FileReader.prototype.readAsArrayBuffer;
    let resume: () => void = () => { throw new Error("The file read has not started"); };
    // Let the browser read the real bytes once the test has inspected the pending UI.
    FileReader.prototype.readAsArrayBuffer = function (this: FileReader, blob) {
      FileReader.prototype.readAsArrayBuffer = read;
      resume = () => read.call(this, blob);
    };
    return () => resume();
  });
  return async () => {
    await deferredRead.evaluate(resume => resume());
    await deferredRead.dispose();
  };
}
