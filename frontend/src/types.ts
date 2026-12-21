export type RoomMode = "private" | "public";
export type RoomPhase =
  | "waiting"
  | "spinning"
  | "playing"
  | "review"
  | "round_summary"
  | "finished";
export type WordStatus = "unique" | "duplicate" | "invalid" | "empty";

export interface GameConfig {
  categories: string[];
  totalRounds: number;
  roundSeconds: number; // 0 = Sin tiempo
  reviewSeconds: number;
}

export type BotDifficulty = "facil" | "medio" | "dificil";

export interface PlayerInfo {
  id: string;
  name: string;
  tag: string;
  isHost: boolean;
  isBot?: boolean;
  botDifficulty?: BotDifficulty | null;
  score: number;
  connected: boolean;
  readyNext: boolean;
}

export interface WordEvaluation {
  raw: string;
  points: number;
  autoPoints: number;
  status: WordStatus;
  vetoVotes: string[];
  scoreVotes: Record<string, number>;
  voteCounts: Record<string, number>;
}

export interface RoundSummary {
  roundNumber: number;
  letter: string;
  startedAt: number;
  endsAt: number | null;
  spinEndsAt: number | null;
  stoppedBy: string | null;
  stoppedByName: string | null;
  reviewCategoryIndex: number;
  locked: boolean;
  roundScores: Record<string, number>;
  myAnswers?: Record<string, string>;
  evaluations?: Record<string, Record<string, WordEvaluation>>;
}

export interface RoomState {
  code: string;
  mode: RoomMode;
  phase: RoomPhase;
  config: GameConfig;
  players: PlayerInfo[];
  currentRoundNumber: number;
  rounds: RoundSummary[];
  reviewEndsAt: number | null;
  maxPlayers: number;
  playableLetters?: string[];
}

export interface PublicRoomSummary {
  code: string;
  hostName: string;
  players: number;
  maxPlayers: number;
  totalRounds: number;
  roundSeconds: number;
  categoriesCount: number;
  categories: string[];
}

export interface ServerMessage {
  type:
    | "joined"
    | "room_state"
    | "round_spinning"
    | "round_started"
    | "round_locking"
    | "round_review"
    | "round_summary"
    | "game_finished"
    | "public_rooms"
    | "error"
    | "pong";
  playerId?: string;
  room?: RoomState;
  rooms?: PublicRoomSummary[];
  groqEnabled?: boolean;
  serverTime?: number;
  message?: string;
}

export interface MatchHistoryItem {
  id: string;
  playedAt: string;
  mode: RoomMode;
  roomCode: string;
  playerName: string;
  score: number;
  rank: number;
  totalPlayers: number;
  roundsPlayed: number;
  letters: string[];
}

export interface CategorySetItem {
  id: string;
  name: string;
  categories: string[];
  usedAt: string;
}

export interface UserPreferences {
  playerName: string;
  serverUrl: string;
}
