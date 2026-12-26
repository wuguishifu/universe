import { Controller } from '@nestjs/common';
import { Implement, implement } from '@orpc/nest';

import { thermoRootRouter } from '@projects/thermo-automation-contracts';

import { DaikinService } from '../daikin/daikin.service';

import { LiveService } from './live.service';
import { SettingsService } from './settings.service';
import { TickService } from './tick.service';

@Controller()
export class SettingsController {
  constructor(
    private readonly settingsService: SettingsService,
    private readonly daikinService: DaikinService,
    private readonly liveService: LiveService,
    private readonly tickService: TickService,
  ) {}

  @Implement(thermoRootRouter.settings.get)
  public get() {
    return implement(thermoRootRouter.settings.get).handler(() =>
      this.settingsService.get(),
    );
  }

  @Implement(thermoRootRouter.settings.update)
  public update() {
    return implement(thermoRootRouter.settings.update).handler(
      async ({ input: { body }, errors }) => {
        const current = await this.settingsService.get();
        const switching =
          body.locationId !== undefined &&
          body.locationId !== current.locationId;

        if (switching) {
          const locations = await this.daikinService.getLocations();
          if (
            !locations.some(
              ({ locationName }) => locationName === body.locationId,
            )
          ) {
            throw errors.BAD_REQUEST({
              message: `Location "${body.locationId}" isn't on the Daikin account`,
            });
          }
        }

        const settings = await this.settingsService.update(body);
        if (switching) {
          this.liveService.clearHouse();
          void this.tickService.run();
        }
        await this.liveService.publish();
        return settings;
      },
    );
  }

  @Implement(thermoRootRouter.settings.locations)
  public locations() {
    return implement(thermoRootRouter.settings.locations).handler(async () => {
      const locations = await this.daikinService.getLocations();
      return locations.map(({ locationName, devices }) => ({
        id: locationName,
        devices: devices.map(({ id, name }) => ({ id, name })),
      }));
    });
  }
}
