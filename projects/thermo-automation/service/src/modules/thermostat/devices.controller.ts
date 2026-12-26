import { Controller } from '@nestjs/common';
import { Implement, implement } from '@orpc/nest';

import { thermoRootRouter } from '@projects/thermo-automation-contracts';

import { describeError } from '../daikin/daikin.service';

import { DeviceStatesService } from './device-states.service';
import { LiveService } from './live.service';
import { ManualControlService } from './manual-control.service';
import { SettingsService } from './settings.service';
import { StatusRecordsService } from './status-records.service';

@Controller()
export class DevicesController {
  constructor(
    private readonly deviceStatesService: DeviceStatesService,
    private readonly statusRecordsService: StatusRecordsService,
    private readonly settingsService: SettingsService,
    private readonly liveService: LiveService,
    private readonly manualControlService: ManualControlService,
  ) {}

  @Implement(thermoRootRouter.devices.control)
  public control() {
    return implement(thermoRootRouter.devices.control).handler(
      async ({
        input: {
          params: { deviceId },
          body,
        },
        errors,
      }) => {
        let problem: string | null;
        try {
          problem = await this.manualControlService.apply(deviceId, body);
        } catch (error) {
          throw errors.BAD_GATEWAY({ message: describeError(error) });
        }
        if (problem) throw errors.BAD_REQUEST({ message: problem });
        await this.liveService.publish();
      },
    );
  }

  @Implement(thermoRootRouter.devices.pause)
  public pause() {
    return implement(thermoRootRouter.devices.pause).handler(
      async ({
        input: {
          params: { deviceId },
          body,
        },
        errors,
      }) => {
        const { locationId } = await this.settingsService.get();
        if (!locationId) {
          throw errors.BAD_REQUEST({
            message: 'Pick a location in the settings first',
          });
        }
        const until = new Date(body.until);
        if (until <= new Date()) {
          throw errors.BAD_REQUEST({
            message: 'Pause until a time in the future',
          });
        }
        await this.deviceStatesService.setPausedUntil(
          locationId,
          deviceId,
          until,
        );
        await this.liveService.publish();
        return { pausedUntil: until.toISOString() };
      },
    );
  }

  @Implement(thermoRootRouter.devices.resume)
  public resume() {
    return implement(thermoRootRouter.devices.resume).handler(
      async ({
        input: {
          params: { deviceId },
        },
      }) => {
        const { locationId } = await this.settingsService.get();
        if (!locationId) return;
        await this.deviceStatesService.setPausedUntil(
          locationId,
          deviceId,
          null,
        );
        await this.liveService.publish();
      },
    );
  }

  @Implement(thermoRootRouter.devices.history)
  public history() {
    return implement(thermoRootRouter.devices.history).handler(
      async ({
        input: {
          params: { deviceId },
          query: { hours },
        },
      }) => {
        const { locationId } = await this.settingsService.get();
        if (!locationId) return [];
        const since = new Date(Date.now() - hours * 3_600_000);
        return this.statusRecordsService.history(locationId, deviceId, since);
      },
    );
  }
}
