# Universe Monorepo Instructions and Hints

## NestJS

- If a nest.js application is using convex, it will fail when built into the Docker image because of the buildable `@platform/convex-contracts` lib. To fix this, make sure the `webpack.config.js` is updated to include the custom `BundleBuildableLibsPlugin` from @tools/webpack/bundle-buildable-libs-plugin.
- Whenever we're making a new service that has endpoints, whenever possible we should be creating a contracts library using ts-rest and using the `@TsRestHandler` annotation for controllers. Do not use the plain decorators like `@Post` or `@Get` unless it is necessary.
- Whenever we're making a new controller that has multiple endpoints, always use multiple ts-rest annotated methods for each endpoint instead of a single endpoint with a map of endpoints.
