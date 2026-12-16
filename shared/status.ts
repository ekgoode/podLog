// Shape of GET /api/status, shared by the Worker and the React app.

export const TABLES = ["players", "decks", "games", "game_players"] as const;
export type TableName = (typeof TABLES)[number];

export type Environment = "production" | "preview" | "development";

export type StatusResponse =
  | {
      database: "connected";
      environment: Environment;
      tables: Record<TableName, number>;
      migrations: { applied: number; latest: string | null };
      checkedAt: string;
    }
  | {
      database: "error";
      environment: Environment;
      error: string;
      checkedAt: string;
    };
