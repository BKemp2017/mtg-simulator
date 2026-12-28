// Moxfield links, and getting a deck's list from one.

/** "https://moxfield.com/decks/abc123?x" -> "abc123" */
export const moxfieldId = (link: string) =>
  link
    .trim()
    .match(/^(?:https?:\/\/)?(?:www\.)?moxfield\.com\/decks\/([A-Za-z0-9_-]{6,40})(?:[/?#]\S*)?$/i)?.[1];
export const moxfieldLink = (id: string) => `https://moxfield.com/decks/${id}`;

/** Has Moxfield approved this app? If not, you copy and paste the list instead. */
export const isMoxfieldApproved = async (): Promise<boolean> => {
  const response = await fetch('/api/moxfield');
  return response.ok && (await response.json()).approved === true;
};

/** Fails with a message for the player. */
export async function fetchMoxfieldDeck(id: string): Promise<{ name: string; text: string }> {
  const response = await fetch(`/api/moxfield?deck=${id}`);
  const answer = await response.json();
  if (!response.ok) throw new Error(answer.error);
  return answer;
}
