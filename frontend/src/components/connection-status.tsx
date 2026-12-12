export type ConnectionState = "loading" | "connected" | "error";

type ConnectionStatusProps = {
  state: ConnectionState;
};

const statusMessages: Record<ConnectionState, string> = {
  loading: "Checking backend connection...",
  connected: "Backend and database are connected.",
  error: "Unable to connect to the backend or database.",
};

export function ConnectionStatus({ state }: ConnectionStatusProps) {
  return (
    <p className={`status status--${state}`}>{statusMessages[state]}</p>
  );
}
