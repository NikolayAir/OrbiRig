import type { FullConfig, Reporter, Suite, TestRun } from "@playwright/test/reporter";

export default class BrowserShard implements Reporter {
  async preprocess({ config, suite, testRun }: { config: FullConfig; suite: Suite; testRun: TestRun }) {
    if (!config.shard) return;

    // Consecutive cases often exercise the same expensive layout at different sizes.
    // Assign them to successive shards in discovery order, after project and grep filters.
    const { current, total } = config.shard;
    testRun.skipSharding();
    suite.allTests().forEach((test, index) => {
      if (index % total !== current - 1) testRun.exclude(test);
    });

    if (suite.allTests().length === 0) throw new Error("Browser shard selected no tests");
  }
}
