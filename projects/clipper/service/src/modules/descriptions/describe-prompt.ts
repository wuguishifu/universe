// Only node: imports, so the spec can run this file on Node's type stripping.
import { createHash } from 'node:crypto';

/** Goes up when the prompt or its options change, so `describe-cuts` describes every cut again. */
export const DESCRIPTION_VERSION = 2;

/** The same as MAX_CUT_DESCRIPTION_LENGTH, which limits what a cut's owner writes. */
export const MAX_DESCRIPTION_LENGTH = 2000;

export const DESCRIBE_INSTRUCTION = `You watch short video game clips and describe them so the player can find them again by searching.

The player will search months later for what they remember: what happened, who or what was involved, where it was, how it ended, or what was funny about it. They won't remember the title.

Write 3 to 6 plain sentences that cover, when you can see or hear them:
- what happens, in order, and how it ends
- the characters, enemies, weapons, vehicles, items and abilities involved, by the game's own names when you're sure of them
- where it is: the map, area or kind of place
- what the players are doing or trying to do, and how they react
- what the voices talk about, in your own words. Quote only a short phrase that's clearly heard and memorable

Then always end with one more sentence that names the kind of moment it is, in the everyday words someone would type to find it, such as: a clutch, an ace, a fail, a close call, bad luck, a betrayal, friends trolling each other, a glitch, a jump scare, a running joke, a funny conversation. Name every kind that fits, and none that doesn't.

The audio is the game, the player's microphone and their friends on voice chat, mixed together, often talking over each other. Leave out what you can't make out rather than guess.

State only what you're sure of. When you can't tell which of several things something is, don't list the possibilities ("a tuft or slippers"): use one general word that's true either way ("a gliding item"), or leave it out.

Only describe what's in the clip. Don't say it's a clip, a video or gameplay, don't judge whether it's good, and don't repeat the title or game's name for its own sake.`;

/** The answer's shape, as JSON Schema for Gemini's structured output. */
export const DESCRIBE_ANSWER_SCHEMA = {
  type: 'object',
  properties: { description: { type: 'string' } },
  required: ['description'],
};

export function describeContext({
  game,
  title,
}: {
  game: string | null;
  title: string;
}): string {
  return [
    game
      ? `Game: ${game} (the recorder's name for it, which may have its spaces removed).`
      : "The game isn't known.",
    `Its title, which may be a joke: ${title}`,
  ].join('\n');
}

/** The description in Gemini's answer, or null if there isn't one. */
export function parseDescription(answer: string): string | null {
  let json: unknown;
  try {
    json = JSON.parse(answer);
  } catch {
    return null;
  }
  if (typeof json !== 'object' || json === null || !('description' in json)) {
    return null;
  }
  const { description } = json;
  if (typeof description !== 'string') return null;
  return description.trim().slice(0, MAX_DESCRIPTION_LENGTH) || null;
}

/** The text a cut is embedded as. Changing it makes every vector stale. */
export function searchDocument({
  game,
  title,
  description,
}: {
  game: string | null;
  title: string;
  description: string;
}): string {
  return [game && `Game: ${game}`, `Title: ${title}`, description]
    .filter(Boolean)
    .join('\n');
}

/** Saved with the vector; when the cut's text hashes to something else, the vector is stale. */
export function hashDocument(document: string): string {
  return createHash('sha256').update(document).digest('hex');
}
