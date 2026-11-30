CREATE SCHEMA "finance";
--> statement-breakpoint
CREATE TABLE "finance"."accounts" (
	"account_id" text PRIMARY KEY NOT NULL,
	"item_id" text NOT NULL,
	"name" text NOT NULL,
	"official_name" text,
	"mask" text,
	"type" text NOT NULL,
	"subtype" text,
	"current" numeric,
	"available" numeric,
	"credit_limit" numeric,
	"iso_currency_code" text,
	"unofficial_currency_code" text,
	"synced_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
CREATE TABLE "finance"."balance_snapshots" (
	"account_id" text NOT NULL,
	"item_id" text NOT NULL,
	"date" date NOT NULL,
	"current" numeric,
	"available" numeric,
	"credit_limit" numeric,
	"iso_currency_code" text,
	"unofficial_currency_code" text,
	"recorded_at" timestamp with time zone NOT NULL,
	CONSTRAINT "balance_snapshots_account_id_date_pk" PRIMARY KEY("account_id","date")
);
--> statement-breakpoint
CREATE TABLE "finance"."items" (
	"item_id" text PRIMARY KEY NOT NULL,
	"user_id" text NOT NULL,
	"kind" text NOT NULL,
	"institution_id" text,
	"institution_name" text,
	"products" text[] NOT NULL,
	"encrypted_access_token" text NOT NULL,
	"status" text DEFAULT 'ok' NOT NULL,
	"error_code" text,
	"consent_expires_at" timestamp with time zone,
	"transactions_cursor" text,
	"linked_at" timestamp with time zone DEFAULT now() NOT NULL,
	"last_synced_at" timestamp with time zone,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "finance"."accounts" ADD CONSTRAINT "accounts_item_id_items_item_id_fk" FOREIGN KEY ("item_id") REFERENCES "finance"."items"("item_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "finance"."balance_snapshots" ADD CONSTRAINT "balance_snapshots_item_id_items_item_id_fk" FOREIGN KEY ("item_id") REFERENCES "finance"."items"("item_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "accounts_item_id_idx" ON "finance"."accounts" USING btree ("item_id");--> statement-breakpoint
CREATE INDEX "balance_snapshots_item_id_idx" ON "finance"."balance_snapshots" USING btree ("item_id");--> statement-breakpoint
CREATE INDEX "items_user_id_idx" ON "finance"."items" USING btree ("user_id");