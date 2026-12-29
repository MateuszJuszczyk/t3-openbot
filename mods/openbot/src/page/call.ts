/// <reference path="./t3.d.ts" />
/** A call takes at most 5 million bytes, and its answer 30 seconds. Files and slow answers need more. */
const PIECE = 2_000_000;
export async function askLong(name: string, input?: unknown): Promise<any> {
  const text = JSON.stringify(input) ?? "null";
  let answer: { value?: unknown; late?: string };
  if (text.length <= PIECE) answer = await t3.call("ask", { name, input });
  else {
    const id = crypto.randomUUID();
    for (let index = 0; index * PIECE < text.length; index += 1) await t3.call("piece", { id, index, text: text.slice(index * PIECE, (index + 1) * PIECE) });
    answer = await t3.call("ask", { name, pieces: id });
  }
  while (answer.late !== undefined) answer = await t3.call("late", { id: answer.late });
  return answer.value;
}
