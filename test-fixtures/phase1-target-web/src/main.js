console.error("FND-CONSOLE-001 seeded console error for evidence capture");

fetch("/api/phase1-missing")
  .then((response) => {
    if (!response.ok) {
      throw new Error(`FND-NETWORK-001 failed mock request: ${response.status}`);
    }
  })
  .catch((error) => {
    console.warn(error.message);
  });

