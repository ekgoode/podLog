// Shape of GET /api/status, shared by the Worker and the React app.

export const TABLES = ["users", "pods", "players", "decks", "games", "game_players"] as const;
export type TableName = (typeof TABLES)[number];

export type Environment = "production" | "preview" | "development";

/** How sign-in works here: Cloudflare Access, not set up yet, or the dev stand-in. */
export type SignIn = "access" | "not_configured" | "development";

export type StatusResponse =
  | {
      database: "connected";
      environment: Environment;
      signIn: SignIn;
      tables: Record<TableName, number>;
      migrations: { applied: number; latest: string | null };
      checkedAt: string;
    }
  | {
      database: "error";
      environment: Environment;
      signIn: SignIn;
      error: string;
      checkedAt: string;
    };
