CREATE TABLE "notice_reads" (
	"notice_id" bigint NOT NULL,
	"keyring_id" uuid NOT NULL,
	"read_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "notice_reads_notice_id_keyring_id_pk" PRIMARY KEY("notice_id","keyring_id")
);
--> statement-breakpoint
CREATE TABLE "notices" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"title" text NOT NULL,
	"body" text NOT NULL,
	"level" text DEFAULT 'info' NOT NULL,
	"target" jsonb DEFAULT '{"type":"all"}'::jsonb NOT NULL,
	"show_on_keyring" boolean DEFAULT false NOT NULL,
	"keyring_text" text,
	"send_push" boolean DEFAULT false NOT NULL,
	"is_ad" boolean DEFAULT false NOT NULL,
	"push_result" jsonb,
	"pushed_at" timestamp with time zone,
	"status" text DEFAULT 'draft' NOT NULL,
	"starts_at" timestamp with time zone,
	"ends_at" timestamp with time zone,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"published_at" timestamp with time zone
);
--> statement-breakpoint
ALTER TABLE "installed_functions" DROP CONSTRAINT "installed_functions_function_id_function_version_function_versions_function_id_version_fk";
--> statement-breakpoint
ALTER TABLE "keyring_sessions" ADD COLUMN "previous_refresh_hash" text;--> statement-breakpoint
ALTER TABLE "phones" ADD COLUMN "push_platform" text;--> statement-breakpoint
ALTER TABLE "phones" ADD COLUMN "push_updated_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "notice_reads" ADD CONSTRAINT "notice_reads_notice_id_notices_id_fk" FOREIGN KEY ("notice_id") REFERENCES "public"."notices"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "notice_reads" ADD CONSTRAINT "notice_reads_keyring_id_keyrings_id_fk" FOREIGN KEY ("keyring_id") REFERENCES "public"."keyrings"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "notices_status_idx" ON "notices" USING btree ("status","published_at");--> statement-breakpoint
CREATE UNIQUE INDEX "installed_keyring_slot_uq" ON "installed_functions" USING btree ("keyring_id","slot");