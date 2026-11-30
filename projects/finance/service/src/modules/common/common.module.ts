import { Global, Module } from '@nestjs/common';

import { TokenCipherService } from '../crypto/token-cipher.service';
import { PlaidService } from '../plaid/plaid.service';
import { FinanceStoreService } from '../store/finance-store.service';

import { ConvexService } from './convex.service';

@Global()
@Module({
  providers: [
    ConvexService,
    FinanceStoreService,
    PlaidService,
    TokenCipherService,
  ],
  exports: [
    ConvexService,
    FinanceStoreService,
    PlaidService,
    TokenCipherService,
  ],
})
export class CommonModule {}
