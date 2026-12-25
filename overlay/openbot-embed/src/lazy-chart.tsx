import { formatLocale } from "@openbot/i18n";
import { ChatChart } from "@openbot/charts/chat-chart";
import "@openbot/charts/charts.css";
import type { ChatChartSpec } from "@openbot/contracts/chat-chart";
import { TextProvider } from "@openbot/ui/text";
import { render } from "@solidjs/web";

import type { OpenBotChartMountOptions } from "./types";

export function renderOpenBotChart(
  host: HTMLElement,
  locale: string,
  spec: ChatChartSpec,
  options: OpenBotChartMountOptions,
): () => void {
  return render(
    () => (
      <TextProvider locale={locale as never} formatLocale={formatLocale("system", navigator.language)}>
        <ChatChart
          spec={spec}
          title={options.title}
          fit={{ height: options.height, legend: options.legend, narrow: options.narrow }}
        />
      </TextProvider>
    ),
    host,
  );
}
