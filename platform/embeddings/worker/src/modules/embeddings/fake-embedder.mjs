// A stand-in for the embedder in embedder-process.spec.ts: speaks the same protocol without a model.
// Each text input's vector is [its length], and each image's is [its path's length]. Some text inputs
// make it misbehave: "crash" exits, "error" answers with an error, "hang" never answers, "slow"
// answers after 200ms. An image whose path contains "corrupt" fails on its own. With --fail-start it
// exits before it's ready; with --image it says it embeds images too.
import { writeSync } from 'node:fs';
import { createInterface } from 'node:readline';

const send = (message) => writeSync(3, JSON.stringify(message) + '\n');

if (process.argv.includes('--fail-start')) {
  console.error('could not load the model');
  process.exit(1);
}

console.log('a library printing to stdout');
send({
  type: 'ready',
  dimensions: 1,
  inputTypes: process.argv.includes('--image') ? ['text', 'image'] : ['text'],
});

createInterface({ input: process.stdin }).on('line', async (line) => {
  const { id, inputs: items } = JSON.parse(line);
  const inputs = items.map((item) =>
    item.type === 'text' ? item.content : item.path,
  );
  if (inputs.includes('crash')) process.exit(3);
  if (inputs.includes('hang')) return;
  if (inputs.includes('error')) {
    send({ type: 'error', id, message: 'ValueError: bad input' });
    return;
  }
  if (inputs.includes('slow')) {
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
  const vector = (n) => {
    const bytes = Buffer.alloc(4);
    bytes.writeFloatLE(n);
    return bytes.toString('base64');
  };
  send({
    type: 'result',
    id,
    embeddings: items.map((item, i) =>
      item.type === 'image' && item.path.includes('corrupt')
        ? { error: { code: 'decode_failed', message: 'not an image' } }
        : {
            vector: vector(inputs[i].length),
            tokens: inputs[i].length + 1,
            truncated: false,
          },
    ),
  });
});
