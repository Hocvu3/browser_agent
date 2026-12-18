import { render } from "preact";
import { App } from "../../ui/App";
import "../../ui/style.css";

render(<App initialTab="settings" standalone />, document.getElementById("app")!);
