export type WebhooksGatewayClientConfig = {
  /** WEBHOOKS_GATEWAY_SERVICE_URL: the gateway's origin */
  webhooksGatewayServiceUrl: string;
  /** WEBHOOKS_GATEWAY_SERVICE_AUTH_TOKEN: the gateway's `API_TOKEN`. */
  webhooksGatewayServiceAuthToken: string;
  /** The `<service>` in `/webhooks/<service>/<endpoint>`, e.g. `finance-service`. */
  serviceName: string;
  /**
   * Where the gateway can reach this instance.
   * `/webhooks/<serviceName>/<endpoint>` is forwarded to `<serviceBaseUrl>/<endpoint>`.
   */
  serviceBaseUrl: string;
};
