import { z } from 'zod';

import { join } from 'node:path';

import { exec } from './exec';

const nxProjectSchema = z.object({
  name: z.string(),
  root: z.string(),
  targets: z.record(
    z.string(),
    z.object({
      defaultConfiguration: z.string().optional(),
      configurations: z.record(z.string(), z.unknown()).optional(),
    }),
  ),
});

export type NxProject = z.infer<typeof nxProjectSchema>;

export function nxBin(workspaceRoot: string): string {
  return join(workspaceRoot, 'node_modules', '.bin', 'nx');
}

export async function showProject(
  workspaceRoot: string,
  name: string,
): Promise<NxProject> {
  const json = await exec(
    nxBin(workspaceRoot),
    ['show', 'project', name, '--json'],
    {
      cwd: workspaceRoot,
    },
  );
  return nxProjectSchema.parse(JSON.parse(json));
}

/**
 * The configuration `nx run project:target` would use: the given one if the target has it,
 * otherwise the target's default.
 */
export function configurationFor(
  project: NxProject,
  target: string,
  requested: string | undefined,
): string | undefined {
  const config = project.targets[target];
  if (!config) {
    throw new Error(`${project.name} has no ${target} target`);
  }
  if (requested) {
    if (!config.configurations?.[requested]) {
      throw new Error(
        `${project.name}:${target} has no ${requested} configuration`,
      );
    }
    return requested;
  }
  return config.defaultConfiguration;
}
