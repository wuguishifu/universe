import type { FactoryProvider } from '@nestjs/common';

import type { McpToolset } from '@platform/mcp-toolkit';
import { createFinanceToolset } from '@projects/finance-mcp';
import { createMegaToolset } from '@projects/mega-client-mcp';
import { createThermoToolset } from '@projects/thermo-automation-mcp';

import { EnvironmentService } from '../../config/environment';

export const TOOLSETS = Symbol('TOOLSETS');

/** Every project's tools. To add a project, add its toolset here and its service URL to the environment. */
export const toolsetsProvider: FactoryProvider<McpToolset[]> = {
  provide: TOOLSETS,
  inject: [EnvironmentService],
  useFactory: ({ environment }: EnvironmentService) => [
    createThermoToolset({ baseUrl: environment.thermoAutomationServiceUrl }),
    createMegaToolset({ baseUrl: environment.megaClientServiceUrl }),
    createFinanceToolset({
      baseUrl: environment.financeServiceUrl,
      apiToken: environment.financeServiceApiToken,
      users: environment.financeUsers,
    }),
  ],
};
