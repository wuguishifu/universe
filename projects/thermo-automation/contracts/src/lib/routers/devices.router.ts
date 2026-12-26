import { z } from 'zod';

import { oc } from '../contract';
import { type ManualControl, Mode } from '../control';
import { historyPointSchema } from '../snapshot';

const deviceParams = z.object({ deviceId: z.string().min(1) });

const manualControlSchema = z
  .object({
    mode: z
      .literal([Mode.Off, Mode.Heat, Mode.Cool, Mode.Auto, Mode.EmergencyHeat])
      .optional(),
    heatSetpointC: z.number().optional(),
    coolSetpointC: z.number().optional(),
  })
  .refine(
    (body) => Object.values(body).some((value) => value !== undefined),
    'Change the mode or a setpoint',
  ) satisfies z.ZodType<ManualControl>;

export const devicesRouter = oc.prefix('/devices').router({
  control: oc
    .route({
      method: 'POST',
      path: '/{deviceId}/control',
      successStatus: 204,
      description:
        "Set the mode and/or setpoints by hand. Fields left out keep the thermostat's current " +
        "value, read fresh, and nothing is adjusted to fit. Automations aren't paused.",
    })
    .input(z.object({ params: deviceParams, body: manualControlSchema }))
    .output(z.void())
    .errors({
      BAD_REQUEST: {},
      /** Daikin's API failed. */
      BAD_GATEWAY: {},
    }),
  pause: oc
    .route({
      method: 'POST',
      path: '/{deviceId}/pause',
      description:
        'Leave the device alone until `until`. Readings are still recorded.',
    })
    .input(
      z.object({
        params: deviceParams,
        body: z.object({ until: z.iso.datetime() }),
      }),
    )
    .output(z.object({ pausedUntil: z.iso.datetime() }))
    .errors({ BAD_REQUEST: {} }),
  resume: oc
    .route({
      method: 'POST',
      path: '/{deviceId}/resume',
      successStatus: 204,
    })
    .input(z.object({ params: deviceParams }))
    .output(z.void()),
  history: oc
    .route({
      method: 'GET',
      path: '/{deviceId}/history',
      description:
        "The device's recorded readings at the selected location, oldest first.",
    })
    .input(
      z.object({
        params: deviceParams,
        query: z.object({
          hours: z.coerce
            .number()
            .min(1)
            .max(24 * 7)
            .default(24),
        }),
      }),
    )
    .output(historyPointSchema.array()),
});
