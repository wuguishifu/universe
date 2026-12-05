import { Global, Module } from '@nestjs/common';

import { TokenCipherService } from '../crypto/token-cipher.service';
import { PlaidService } from '../plaid/plaid.service';
import { FinanceStoreService } from '../store/finance-store.service';

@Global()
@Module({
  providers: [FinanceStoreService, PlaidService, TokenCipherService],
  exports: [FinanceStoreService, PlaidService, TokenCipherService],
})
export class CommonModule {}
