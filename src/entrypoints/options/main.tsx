import { render } from "preact";
import { App } from "../../ui/App";
import "../../ui/style.css";

render(<App initialView="settings" standalone />, document.getElementById("app")!);
