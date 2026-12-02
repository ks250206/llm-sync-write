import { createRoot } from "react-dom/client";
import "@fontsource-variable/noto-sans-jp";
import "@fontsource/hind/latin-400.css";
import "@fontsource/hind/latin-600.css";
import "@fontsource/hind/latin-700.css";
import "./style.css";
import App from "./App";
createRoot(document.getElementById("root")!).render(<App />);
