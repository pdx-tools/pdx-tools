import { IdeaGroupsChart } from "./IdeaGroupsChart";
import type { ChartDrawer } from "../../store/eu4Store";
import { AnnualIncome, AnnualScore, AnnualNationSize, AnnualInflation } from "./annual-ledger";
import { Overview } from "./health/Overview";
import { WarTable } from "./WarTable";
import { CasualtiesTable } from "./casualties/CasualtiesTable";
import { CountriesExpensesTable } from "./CountriesExpensesTable";
import { CountriesIncomeTable } from "./CountriesIncomeTable";
import { CountriesTotalExpensesTable } from "./CountriesTotalExpensesTable";
import { GeographicalDevelopmentTree } from "./GeographicalDevelopmentTree";
import { OwnedDevelopmentStatesTree } from "./OwnedDevelopmentStatesTree";
import { ProvinceDataTable } from "./ProvinceDataTable";
import { DevEfficiency } from "./DevEfficiency";
import { ManaExpenditure } from "./ManaExpenditure";
import { ManaTotals } from "./ManaTotals";
import { ProvinceDevelopmentDensity } from "./ProvinceDevelopmentDensity";

interface VizRendererProps {
  chart: ChartDrawer["chart"];
}

export const VizRenderer = ({ chart }: VizRendererProps) => {
  switch (chart.kind) {
    case "idea-group":
      return <IdeaGroupsChart />;
    case "monthly-income":
      return <AnnualIncome />;
    case "score":
      return <AnnualScore />;
    case "nation-size":
      return <AnnualNationSize />;
    case "inflation":
      return <AnnualInflation />;
    case "overview":
      return <Overview />;
    case "income-table":
      return <CountriesIncomeTable />;
    case "expense-table":
      return <CountriesExpensesTable />;
    case "total-expense-table":
      return <CountriesTotalExpensesTable />;
    case "casualties":
      return <CasualtiesTable />;
    case "wars":
      return <WarTable />;
    case "geographical-development":
      return <GeographicalDevelopmentTree />;
    case "owned-development-states":
      return <OwnedDevelopmentStatesTree />;
    case "provinces":
      return <ProvinceDataTable owner={chart.owner} />;
    case "dev-efficiency":
      return <DevEfficiency />;
    case "province-dev-density":
      return <ProvinceDevelopmentDensity />;
    case "mana-expenditure":
      return <ManaTotals />;
    case "mana-by-category":
      return <ManaExpenditure />;
  }
};
