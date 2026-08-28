// Prompt API model load and time-to-first-token test.

function getLanguageModel() {
    // Try the new API first, then fall back to legacy.
    return window.LanguageModel ? window.LanguageModel : window.ai?.languageModel;
}

const PROMPT = "Hi";
let activeSession = null;
let activeController = null;
let runNumber = 0;

const elements = {};

function setModelStatus(status, message) {
    const statusStyles = {
        available: ["check_circle", "text-green-400"],
        downloadable: ["download", "text-yellow-400"],
        downloading: ["downloading", "text-yellow-400"],
        unavailable: ["error", "text-red-400"],
        error: ["error", "text-red-400"]
    };
    const [icon, className] = statusStyles[status] || ["help", "text-gray-400"];

    elements.modelIcon.innerText = icon;
    elements.modelIcon.className = `material-icons ${className}`;
    elements.modelStatus.innerText = message;
}

function setTestState(state, message) {
    elements.testStatus.innerText = state;
    elements.testStatus.className =
        state === "Running" ? "text-yellow-400" :
        state === "Error" ? "text-red-400" :
        state === "Complete" ? "text-green-400" : "";
    elements.testMessage.innerText = message;
}

function clearResults() {
    elements.loadTime.innerText = "--";
    elements.ttft.innerText = "--";
    elements.totalTime.innerText = "--";
    elements.firstChunk.innerText = "--";
}

async function destroyActiveSession() {
    if (activeController) {
        activeController.abort();
        activeController = null;
    }

    const session = activeSession;
    activeSession = null;
    if (session && typeof session.destroy === "function") {
        await session.destroy();
    }
}

async function getAvailability(languageModel) {
    if (!languageModel || typeof languageModel.availability !== "function") {
        return "unavailable";
    }
    return languageModel.availability();
}

function explainAvailability(availability) {
    switch (availability) {
        case "available":
            setModelStatus("available", "Model: Available");
            return "The model is available. Click Run test to begin.";
        case "downloadable":
            setModelStatus("downloadable", "Model: Downloadable");
            return "The model must be downloaded first. This page will not start the download.";
        case "downloading":
            setModelStatus("downloading", "Model: Downloading");
            return "The model is currently downloading. Wait for it to finish, then run the test again.";
        default:
            setModelStatus("unavailable", `Model: ${availability || "Unavailable"}`);
            return "The Prompt API or model is unavailable in this browser.";
    }
}

async function refreshAvailability() {
    const languageModel = getLanguageModel();
    if (!languageModel) {
        setModelStatus("unavailable", "Model: Prompt API not detected");
        setTestState("Ready", "Enable the Prompt API in a supported browser before running this test.");
        return;
    }

    try {
        const availability = await getAvailability(languageModel);
        setTestState("Ready", explainAvailability(availability));
    } catch (error) {
        setModelStatus("error", "Model: Availability check failed");
        setTestState("Error", `Could not check model availability: ${error.message || error}`);
    }
}

async function runTest() {
    const thisRun = ++runNumber;
    elements.runButton.disabled = true;
    clearResults();
    setTestState("Running", "Stopping any prior session...");

    try {
        await destroyActiveSession();

        const languageModel = getLanguageModel();
        if (!languageModel) {
            throw new Error("Prompt API is not detected in this browser.");
        }

        setTestState("Running", "Checking model availability...");
        const availability = await getAvailability(languageModel);
        const availabilityMessage = explainAvailability(availability);
        if (availability !== "available") {
            setTestState("Error", availabilityMessage);
            return;
        }

        activeController = new AbortController();
        setTestState("Running", "Creating model session...");
        const loadStart = performance.now();
        activeSession = await languageModel.create({ signal: activeController.signal });
        const loadTime = performance.now() - loadStart;

        if (thisRun !== runNumber) {
            return;
        }

        elements.loadTime.innerText = loadTime.toFixed(2);
        setTestState("Running", `Prompting exactly "${PROMPT}" and waiting for the first chunk...`);

        const ttftStart = performance.now();
        const stream = activeSession.promptStreaming(PROMPT);
        let firstChunk;
        for await (const chunk of stream) {
            firstChunk = chunk;
            break;
        }

        if (firstChunk === undefined) {
            throw new Error("The response stream ended before producing a chunk.");
        }

        const ttft = performance.now() - ttftStart;
        elements.ttft.innerText = ttft.toFixed(2);
        elements.totalTime.innerText = (loadTime + ttft).toFixed(2);
        elements.firstChunk.innerText = String(firstChunk);
        setTestState("Complete", `Completed with prompt "${PROMPT}".`);
    } catch (error) {
        if (error.name === "AbortError" && thisRun !== runNumber) {
            return;
        }
        setModelStatus("error", "Model: Test failed");
        setTestState("Error", error.message || String(error));
    } finally {
        if (thisRun === runNumber) {
            try {
                await destroyActiveSession();
            } catch (error) {
                setTestState("Error", `Test finished, but the model session could not be destroyed: ${error.message || error}`);
            }
            elements.runButton.disabled = false;
        }
    }
}

window.addEventListener("DOMContentLoaded", () => {
    elements.modelIcon = document.getElementById("model-icon");
    elements.modelStatus = document.getElementById("model-status");
    elements.runButton = document.getElementById("run-test");
    elements.loadTime = document.getElementById("load-time");
    elements.ttft = document.getElementById("ttft");
    elements.totalTime = document.getElementById("total-time");
    elements.firstChunk = document.getElementById("first-chunk");
    elements.testMessage = document.getElementById("test-message");
    elements.testStatus = document.getElementById("test-status");

    elements.runButton.addEventListener("click", runTest);
    window.addEventListener("pagehide", () => {
        runNumber++;
        void destroyActiveSession();
    });

    void refreshAvailability();
});
