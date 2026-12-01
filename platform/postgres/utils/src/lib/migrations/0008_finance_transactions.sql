CREATE TABLE "finance"."transactions" (
	"transaction_id" text PRIMARY KEY NOT NULL,
	"item_id" text NOT NULL,
	"account_id" text NOT NULL,
	"amount" numeric NOT NULL,
	"iso_currency_code" text,
	"unofficial_currency_code" text,
	"date" date NOT NULL,
	"authorized_date" date,
	"name" text NOT NULL,
	"merchant_name" text,
	"category_primary" text,
	"category_detailed" text,
	"payment_channel" text,
	"pending" boolean NOT NULL,
	"pending_transaction_id" text,
	"logo_url" text,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "finance"."balance_snapshots" ADD COLUMN "type" text;--> statement-breakpoint
ALTER TABLE "finance"."transactions" ADD CONSTRAINT "transactions_item_id_items_item_id_fk" FOREIGN KEY ("item_id") REFERENCES "finance"."items"("item_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "transactions_item_id_idx" ON "finance"."transactions" USING btree ("item_id");--> statement-breakpoint
CREATE INDEX "transactions_date_idx" ON "finance"."transactions" USING btree ("date" DESC NULLS LAST,"transaction_id" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "transactions_account_id_date_idx" ON "finance"."transactions" USING btree ("account_id","date" DESC NULLS LAST);--> statement-breakpoint
UPDATE "finance"."balance_snapshots" AS "s" SET "type" = "a"."type" FROM "finance"."accounts" AS "a" WHERE "a"."account_id" = "s"."account_id" AND "s"."type" IS NULL;
