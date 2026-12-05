# nest-convex-auth

`ConvexJwtGuard` for NestJS routes called on behalf of a user signed in with Convex Auth, such as a
Next app's server passing on `convexAuthNextjsToken()`.

## How it works

The request needs `Authorization: Bearer <Convex Auth JWT>`. The guard:

1. Checks the JWT against `${convexSiteUrl}/.well-known/jwks.json` (issuer `convexSiteUrl`, audience
   `convex`). The user is the token's subject (`<userId>|<sessionId>`). A bad token gets a 401; a
   JWKS that can't be fetched gets a 503.
2. Asks Convex, as that user, whether they have a grant for the module's `app`
   (`api.access.viewer.status`). Without one, 403. Revoking a grant takes effect on the next
   request; signing out doesn't revoke a token already issued (they last an hour).

```ts
@Module({
  imports: [
    ConvexAuthModule.forRootAsync({
      inject: [EnvironmentService],
      useFactory: ({ environment }: EnvironmentService) => ({
        convexUrl: environment.convexUrl, // CONVEX_URL
        convexSiteUrl: environment.convexSiteUrl, // CONVEX_SITE_URL
        app: 'janktm',
      }),
    }),
  ],
})
export class AppModule {}

@UseGuards(ConvexJwtGuard)
@Controller()
export class MyController {
  @TsRestHandler(contract.route)
  public route(@UserId() userId: Id<'users'>) { ... }
}
```

Apps with `hasConvex` in `environment-config.json` get `CONVEX_URL` and `CONVEX_SITE_URL` from
`nx setup environment`.
