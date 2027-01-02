/** Gives the browser a text to save as a file. */
export function download(name: string, text: string) {
  const url = URL.createObjectURL(new Blob([text], { type: 'text/plain' }));
  const a = document.createElement('a');
  a.href = url; a.download = name; a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/** Saves a program, under a name that other simulators open. */
export const downloadProgram = (name: string, source: string) => download(/\.(s|asm)$/i.test(name) ? name : `${name}.s`, source);
