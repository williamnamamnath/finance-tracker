import { Chart as ChartJS, ArcElement, Tooltip } from "chart.js";
import { Doughnut } from "react-chartjs-2";

ChartJS.register(ArcElement, Tooltip);

type Props = {
  budget: number;
  spent: number;
};

const SPENT_COLOR = "rgba(239,68,68,0.85)";
const REMAINING_COLOR = "rgba(34,197,94,0.85)";

export default function BudgetChart({ budget, spent }: Props) {
  const percentUsed = budget > 0 ? (spent / budget) * 100 : 0;
  const overBudget = spent > budget;
  const spentSlice = Math.min(spent, budget);
  const remainingSlice = Math.max(budget - spent, 0);

  return (
    <div className="relative w-48 h-48 mx-auto">
      <Doughnut
        data={{
          labels: ["Spent", "Remaining"],
          datasets: [{
            data: [spentSlice, remainingSlice],
            backgroundColor: [SPENT_COLOR, REMAINING_COLOR],
            borderWidth: 0,
          }],
        }}
        options={{
          cutout: "72%",
          plugins: {
            legend: { display: false },
            tooltip: {
              callbacks: {
                label: ctx => ` ${ctx.label}: $${Number(ctx.raw).toFixed(2)}`,
              },
            },
          },
        }}
      />
      <div className="absolute inset-0 flex flex-col items-center justify-center pointer-events-none">
        <span className={`text-2xl font-bold tabular-nums ${overBudget ? "text-red-500" : "text-gray-900"}`}>
          {Math.round(percentUsed)}%
        </span>
        <span className="text-xs text-gray-400">used</span>
      </div>
    </div>
  );
}
