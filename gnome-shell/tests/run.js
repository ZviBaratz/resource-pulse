// Entry point: gjs -m gnome-shell/tests/run.js
// Its first import is the live-session barrier (liveSessionBarrier.js): the rows
// run only in a process started with no reachable session or system bus and a
// config home that cannot exist (so no herdr socket), so a fake a row leaves out
// can never reach the live session, and in one fixed time zone; a
// runner started otherwise runs itself again so. Every test file is imported by
// a STATIC list, so a missing file is an import error and never a silently
// smaller run.
import './liveSessionBarrier.js';
import GLib from 'gi://GLib';
import {runAll} from './harness.js';
import './harness.test.js';
import './liveSessionBarrier.test.js';
import './jsonFields.test.js';
import './pressure.test.js';
import './machineConditions.test.js';
import './machineCaptions.test.js';
import './cockpitCaptions.test.js';
import './markFace.test.js';
import './fadeIn.test.js';
import './wrappedRows.test.js';
import './surfaceLuminance.test.js';
import './compactCardGeometry.test.js';
import './monitorGeometry.test.js';
import './monitorText.test.js';
import './monitorGraph.test.js';
import './plotMoment.test.js';
import './plotMomentPlaces.test.js';
import './chipMarkup.test.js';
import './monitorPresentBoxes.test.js';
import './agentsTrack.test.js';
import './traceGraph.test.js';
import './traceRaster.test.js';
import './halfResolutionTrace.test.js';
import './history.test.js';
import './pressureHistories.test.js';
import './missedTicks.test.js';
import './pressureStrip.test.js';
import './format.test.js';
import './wiring.test.js';
import './visibility.test.js';
import './protocol.test.js';
import './cockpitProtocol.test.js';
import './sessionsProtocol.test.js';
import './checksProtocol.test.js';
import './cockpitConfig.test.js';
import './cockpitComposition.test.js';
import './cockpitCompositionThresholds.test.js';
import './cockpitCompositionReadings.test.js';
import './cockpitCompositionInputs.test.js';
import './cockpitCompositionWalks.test.js';
import './cockpitCompositionChecks.test.js';
import './cockpitHeldBackLine.test.js';
import './keptCockpitComposition.test.js';
import './sessionsFlow.test.js';
import './sessionsColumnCount.test.js';
import './cockpitMonitor.test.js';
import './cockpitStaleness.test.js';
import './cockpitFormat.test.js';
import './cockpitTooltipLines.test.js';
import './captionTooltipReadings.test.js';
import './hoveredCaptionTooltip.test.js';
import './cockpitPointerGlue.test.js';
import './clickDestinations.test.js';
import './clickDestinationsGlue.test.js';
import './plateCaptions.test.js';
import './plateCells.test.js';
import './measuredLengths.test.js';
import './measuredTextWidths.test.js';
import './measuredMonitorHeights.test.js';
import './cockpitLengthsMeasurer.test.js';
import './mountFaults.test.js';
import './tileRenderGate.test.js';
import './heaviestRankings.test.js';
import './connectionsLinks.test.js';
import './connectionsFit.test.js';
import './cockpitInteraction.test.js';
import './cockpitWiring.test.js';
import './cockpitLayerParts.test.js';
import './processTree.test.js';
import './nameGuard.test.js';
import './sessions.test.js';
import './claudeSessionFiles.test.js';
import './sessionOrder.test.js';
import './sessionStateHistory.test.js';
import './sessionsTileContent.test.js';
import './sessionsTileGeometry.test.js';
import './sessionsTileSlots.test.js';
import './checksHour.test.js';
import './checksTileWords.test.js';
import './checksTileFit.test.js';
import './cockpitChecksSource.test.js';
import './dropdownSessionsLayout.test.js';
import './network.test.js';
import './mounts.test.js';
import './herdrSocket.test.js';
import './cockpitSources.test.js';
import './cockpitChangedSize.test.js';
import './client.test.js';
import './samplerSessionsClient.test.js';
import './samplerChecksClient.test.js';
import './cockpitClient.test.js';
import './displayConfig.test.js';
import './cockpitSourceDrawing.test.js';
import './cockpitGlue.test.js';
import './sessionsTileGlue.test.js';
import './waitingFadesGlue.test.js';
import './waitingBayGlue.test.js';
import './captionsLineFadeGlue.test.js';
import './graph.test.js';
import './topbarColumns.test.js';
import './lifecycle.test.js';
import './nestedHarness.test.js';
import './perfProbe.test.js';
import './momentProbe.test.js';
import './cockpitCheck.test.js';
import './imports.test.js';

const EXIT_CODE_TEST_FAILURE = 1;
const EXIT_CODE_HARNESS_ERROR = 2;

const mainLoop = new GLib.MainLoop(null, false);
let exitCode = 0;

runAll()
    .then(({passCount, failCount, rows}) => {
        rows.forEach(row => print(row));
        print(`JS-TALLY pass=${passCount} fail=${failCount}`);
        if (failCount > 0)
            exitCode = EXIT_CODE_TEST_FAILURE;
    })
    .catch(error => {
        printerr(`harness error: ${error.message}`);
        exitCode = EXIT_CODE_HARNESS_ERROR;
    })
    .finally(() => mainLoop.quit());

mainLoop.run();
imports.system.exit(exitCode);
