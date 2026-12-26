import { Controller } from '@nestjs/common';
import { Implement, implement, ORPCError } from '@orpc/nest';

import {
  type AutomationInput,
  thermoRootRouter,
} from '@projects/thermo-automation-contracts';

import { AutomationsService } from './automations.service';
import { LiveService } from './live.service';
import { SettingsService } from './settings.service';

const noLocation = () =>
  new ORPCError('BAD_REQUEST', {
    message: 'Pick a location in the settings first',
  });

const notFound = (id: number) =>
  new ORPCError('NOT_FOUND', { message: `No automation ${id}` });

@Controller()
export class AutomationsController {
  constructor(
    private readonly automationsService: AutomationsService,
    private readonly settingsService: SettingsService,
    private readonly liveService: LiveService,
  ) {}

  @Implement(thermoRootRouter.automations.list)
  public list() {
    return implement(thermoRootRouter.automations.list).handler(async () => {
      const { locationId } = await this.settingsService.get();
      return locationId ? await this.automationsService.list(locationId) : [];
    });
  }

  @Implement(thermoRootRouter.automations.create)
  public create() {
    return implement(thermoRootRouter.automations.create).handler(
      async ({ input: { body } }) => {
        const { locationId } = await this.settingsService.get();
        if (!locationId) throw noLocation();
        this.checkDevice(body);

        const automation = await this.automationsService.create(
          locationId,
          body,
        );
        await this.liveService.publish();
        return automation;
      },
    );
  }

  @Implement(thermoRootRouter.automations.update)
  public update() {
    return implement(thermoRootRouter.automations.update).handler(
      async ({
        input: {
          params: { id },
          body,
        },
      }) => {
        const { locationId } = await this.settingsService.get();
        if (!locationId) throw noLocation();
        this.checkDevice(body);

        const automation = await this.automationsService.update(
          locationId,
          id,
          body,
        );
        if (!automation) throw notFound(id);
        await this.liveService.publish();
        return automation;
      },
    );
  }

  @Implement(thermoRootRouter.automations.remove)
  public remove() {
    return implement(thermoRootRouter.automations.remove).handler(
      async ({
        input: {
          params: { id },
        },
      }) => {
        const { locationId } = await this.settingsService.get();
        if (
          !locationId ||
          !(await this.automationsService.remove(locationId, id))
        ) {
          throw notFound(id);
        }
        await this.liveService.publish();
      },
    );
  }

  private checkDevice({ deviceId }: AutomationInput) {
    if (this.liveService.knowsDevice(deviceId)) return;
    throw new ORPCError('BAD_REQUEST', {
      message: `No device ${deviceId} at this location`,
    });
  }
}
