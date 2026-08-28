// Prompt API model load and time-to-first-token test.

function getLanguageModel() {
    // Try the new API first, then fall back to legacy.
    return window.LanguageModel ? window.LanguageModel : window.ai?.languageModel;
}

const PROMPT = "Hi";
let activeSession = null;
let activeController = null;
let operationNumber = 0;
let availabilityResult = null;
let busy = false;
const measurements = {
    availability: null,
    create: null,
    ttft: null
};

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
        state === "Blocked" ? "text-yellow-400" :
        state === "Complete" ? "text-green-400" : "";
    elements.testMessage.innerText = message;
}

function updateTotal() {
    const completed = Object.values(measurements).filter(value => value !== null);
    elements.totalTime.innerText = completed.length
        ? completed.reduce((total, value) => total + value, 0).toFixed(2)
        : "--";
}

function clearResults() {
    measurements.availability = null;
    measurements.create = null;
    measurements.ttft = null;
    elements.availabilityTime.innerText = "--";
    elements.availabilityResult.innerText = "--";
    elements.loadTime.innerText = "--";
    elements.ttft.innerText = "--";
    elements.firstChunk.innerText = "--";
    updateTotal();
}

function updateControls() {
    elements.runButton.disabled = busy;
    elements.checkAvailabilityButton.disabled = busy;
    elements.createSessionButton.disabled = busy || availabilityResult !== "available";
    elements.promptSessionButton.disabled = busy || !activeSession;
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

function requireLanguageModel() {
    const languageModel = getLanguageModel();
    if (!languageModel ||
        typeof languageModel.availability !== "function" ||
        typeof languageModel.create !== "function") {
        throw new Error("Prompt API is not detected in this browser.");
    }
    return languageModel;
}

function explainAvailability(availability) {
    switch (availability) {
        case "available":
            setModelStatus("available", "Model: Available");
            return "The model is available. You can create a model/session.";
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

function beginOperation(message) {
    const operation = ++operationNumber;
    busy = true;
    setTestState("Running", message);
    updateControls();
    return operation;
}

function finishOperation(operation) {
    if (operation === operationNumber) {
        busy = false;
        updateControls();
    }
}

async function measureAvailability(operation) {
    const languageModel = requireLanguageModel();
    const start = performance.now();
    try {
        const result = await languageModel.availability();
        const elapsed = performance.now() - start;
        if (operation !== operationNumber) {
            return null;
        }
        availabilityResult = result;
        measurements.availability = elapsed;
        elements.availabilityTime.innerText = elapsed.toFixed(2);
        elements.availabilityResult.innerText = result;
        updateTotal();
        return result;
    } catch (error) {
        if (operation === operationNumber) {
            const elapsed = performance.now() - start;
            measurements.availability = elapsed;
            elements.availabilityTime.innerText = elapsed.toFixed(2);
            elements.availabilityResult.innerText = "Error";
            updateTotal();
        }
        throw error;
    }
}

async function measureCreate(operation) {
    const languageModel = requireLanguageModel();
    activeController = new AbortController();
    const controller = activeController;
    const start = performance.now();

    try {
        const session = await languageModel.create({ signal: controller.signal });
        const elapsed = performance.now() - start;
        if (operation !== operationNumber) {
            if (typeof session.destroy === "function") {
                await session.destroy();
            }
            return false;
        }

        activeSession = session;
        measurements.create = elapsed;
        elements.loadTime.innerText = elapsed.toFixed(2);
        updateTotal();
        return true;
    } catch (error) {
        if (operation === operationNumber) {
            const elapsed = performance.now() - start;
            measurements.create = elapsed;
            elements.loadTime.innerText = elapsed.toFixed(2);
            updateTotal();
        }
        throw error;
    }
}

async function measurePrompt(operation) {
    if (!activeSession) {
        throw new Error("Create a model/session before prompting.");
    }

    const start = performance.now();
    try {
        const stream = activeSession.promptStreaming(PROMPT);
        let firstChunk;
        for await (const chunk of stream) {
            firstChunk = chunk;
            break;
        }

        const elapsed = performance.now() - start;
        if (operation !== operationNumber) {
            return false;
        }

        if (firstChunk === undefined) {
            throw new Error("The response stream ended before producing a chunk.");
        }

        measurements.ttft = elapsed;
        elements.ttft.innerText = elapsed.toFixed(2);
        elements.firstChunk.innerText = String(firstChunk);
        updateTotal();
        return true;
    } catch (error) {
        if (operation === operationNumber) {
            const elapsed = performance.now() - start;
            measurements.ttft = elapsed;
            elements.ttft.innerText = elapsed.toFixed(2);
            updateTotal();
        }
        throw error;
    }
}

function showOperationError(operation, error, context) {
    if (operation === operationNumber) {
        if (error.name !== "AbortError") {
            setModelStatus("error", `Model: ${context} failed`);
            setTestState("Error", `${context} failed: ${error.message || error}`);
        }
    }
}

async function checkAvailability() {
    const operation = beginOperation("Stopping any prior session...");
    try {
        await destroyActiveSession();
        if (operation !== operationNumber) {
            return;
        }

        clearResults();
        availabilityResult = null;
        setTestState("Running", "Checking model availability...");
        const result = await measureAvailability(operation);
        if (result === null) {
            return;
        }

        const message = explainAvailability(result);
        setTestState(result === "available" ? "Ready" : "Blocked", message);
    } catch (error) {
        showOperationError(operation, error, "Availability check");
    } finally {
        finishOperation(operation);
    }
}

async function createSession() {
    if (availabilityResult !== "available") {
        return;
    }

    const operation = beginOperation("Creating model/session...");
    try {
        await destroyActiveSession();
        if (operation !== operationNumber) {
            return;
        }

        measurements.create = null;
        measurements.ttft = null;
        elements.loadTime.innerText = "--";
        elements.ttft.innerText = "--";
        elements.firstChunk.innerText = "--";
        updateTotal();
        if (await measureCreate(operation)) {
            setTestState("Ready", "Model/session created. You can now prompt \"Hi\".");
        }
    } catch (error) {
        showOperationError(operation, error, "Model/session creation");
    } finally {
        finishOperation(operation);
    }
}

async function promptSession() {
    if (!activeSession) {
        return;
    }

    const operation = beginOperation(`Prompting exactly "${PROMPT}" and waiting for the first chunk...`);
    try {
        measurements.ttft = null;
        elements.ttft.innerText = "--";
        elements.firstChunk.innerText = "--";
        updateTotal();
        if (await measurePrompt(operation)) {
            setTestState("Complete", `Received the first chunk for prompt "${PROMPT}".`);
        }
    } catch (error) {
        showOperationError(operation, error, "Prompt");
    } finally {
        finishOperation(operation);
    }
}

async function runTest() {
    const operation = beginOperation("Stopping any prior session...");
    try {
        await destroyActiveSession();
        if (operation !== operationNumber) {
            return;
        }

        clearResults();
        availabilityResult = null;
        setTestState("Running", "Checking model availability...");
        const result = await measureAvailability(operation);
        if (result === null) {
            return;
        }

        const availabilityMessage = explainAvailability(result);
        if (result !== "available") {
            setTestState("Blocked", availabilityMessage);
            return;
        }

        setTestState("Running", "Creating model/session...");
        if (!await measureCreate(operation)) {
            return;
        }

        setTestState("Running", `Prompting exactly "${PROMPT}" and waiting for the first chunk...`);
        if (await measurePrompt(operation)) {
            setTestState("Complete", `Completed all steps with prompt "${PROMPT}".`);
        }
    } catch (error) {
        showOperationError(operation, error, "Test");
    } finally {
        if (operation === operationNumber) {
            try {
                await destroyActiveSession();
            } catch (error) {
                setTestState("Error", `Test completed, but session cleanup failed: ${error.message || error}`);
            }
        }
        finishOperation(operation);
    }
}

async function resetTest() {
    const operation = ++operationNumber;
    busy = true;
    updateControls();
    try {
        await destroyActiveSession();
        clearResults();
        availabilityResult = null;
        setModelStatus("unknown", "Model: Not checked");
        setTestState("Ready", "Choose Run test for the complete flow, or start with Check availability for manual execution.");
    } catch (error) {
        setModelStatus("error", "Model: Reset failed");
        setTestState("Error", `Reset failed: ${error.message || error}`);
    } finally {
        if (operation === operationNumber) {
            busy = false;
            updateControls();
        }
    }
}

window.addEventListener("DOMContentLoaded", () => {
    elements.modelIcon = document.getElementById("model-icon");
    elements.modelStatus = document.getElementById("model-status");
    elements.runButton = document.getElementById("run-test");
    elements.resetButton = document.getElementById("reset-test");
    elements.checkAvailabilityButton = document.getElementById("check-availability");
    elements.createSessionButton = document.getElementById("create-session");
    elements.promptSessionButton = document.getElementById("prompt-session");
    elements.availabilityTime = document.getElementById("availability-time");
    elements.availabilityResult = document.getElementById("availability-result");
    elements.loadTime = document.getElementById("load-time");
    elements.ttft = document.getElementById("ttft");
    elements.totalTime = document.getElementById("total-time");
    elements.firstChunk = document.getElementById("first-chunk");
    elements.testMessage = document.getElementById("test-message");
    elements.testStatus = document.getElementById("test-status");

    elements.runButton.addEventListener("click", runTest);
    elements.resetButton.addEventListener("click", resetTest);
    elements.checkAvailabilityButton.addEventListener("click", checkAvailability);
    elements.createSessionButton.addEventListener("click", createSession);
    elements.promptSessionButton.addEventListener("click", promptSession);
    window.addEventListener("pagehide", () => {
        operationNumber++;
        void destroyActiveSession();
    });

    updateControls();
});
