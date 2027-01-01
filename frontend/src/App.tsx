import { AppRoutes } from "./routes/app-routes";

import { AuthProvider } from "./auth/auth-provider";
import { MfaGate } from './auth/mfa-gate';

function App() {
  return <AuthProvider><MfaGate><AppRoutes /></MfaGate></AuthProvider>;
}

export default App;
