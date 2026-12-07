import aggregate from '@convex-dev/aggregate/convex.config.js';
import migrations from '@convex-dev/migrations/convex.config.js';
import resend from '@convex-dev/resend/convex.config.js';
import { defineApp } from 'convex/server';

const app: ReturnType<typeof defineApp> = defineApp();

app.use(resend);
app.use(migrations);
app.use(aggregate);

export default app;
