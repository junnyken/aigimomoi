-- YouTube Learning Channels & Imported Videos Deduplication
CREATE TABLE IF NOT EXISTS "youtube_learning_channels" (
	"id" serial PRIMARY KEY NOT NULL,
	"channel_id" text NOT NULL UNIQUE,
	"channel_name" text NOT NULL,
	"channel_url" text NOT NULL,
	"default_role" "meal_role" DEFAULT 'MAIN' NOT NULL,
	"default_region" text DEFAULT 'Toàn quốc' NOT NULL,
	"style_notes" text,
	"is_active" boolean DEFAULT true NOT NULL,
	"last_scanned_at" timestamp with time zone,
	"created_by_id" integer REFERENCES "users"("id") ON DELETE SET NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "youtube_learning_channels_channel_id_idx" ON "youtube_learning_channels" ("channel_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "youtube_learning_channels_active_idx" ON "youtube_learning_channels" ("is_active");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "youtube_imported_videos" (
	"id" serial PRIMARY KEY NOT NULL,
	"video_id" text NOT NULL UNIQUE,
	"channel_db_id" integer REFERENCES "youtube_learning_channels"("id") ON DELETE SET NULL,
	"channel_name" text,
	"video_title" text NOT NULL,
	"video_url" text NOT NULL,
	"recipe_id" integer REFERENCES "recipes"("id") ON DELETE SET NULL,
	"extract_method" text DEFAULT 'TRANSCRIPT' NOT NULL,
	"status" text DEFAULT 'IMPORTED' NOT NULL,
	"error_message" text,
	"imported_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "youtube_imported_videos_video_id_idx" ON "youtube_imported_videos" ("video_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "youtube_imported_videos_channel_idx" ON "youtube_imported_videos" ("channel_db_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "youtube_imported_videos_recipe_idx" ON "youtube_imported_videos" ("recipe_id");
