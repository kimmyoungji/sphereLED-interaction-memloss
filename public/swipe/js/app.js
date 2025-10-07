// Initialize Three.js scene
let scene, camera, renderer, sphere, container;
let isDragging = false;
let previousMousePosition = { x: 0, y: 0 };
let targetRotation = { x: 0, y: 0 };
let currentRotation = { x: 0, y: 0 };
let ws;

// Connect to the server using native WebSocket
function initSocket() {
    const protocol = location.protocol === 'https:' ? 'wss' : 'ws';
    ws = new WebSocket(`${protocol}://${location.host}/ws-swipe`);

    ws.onopen = () => {
        // connection established
    };

    ws.onmessage = (event) => {
        try {
            const { type, payload } = JSON.parse(event.data);
            if (type === 'user_count') {
                const count = payload;
                document.getElementById('user-count').textContent = `${count} user${count !== 1 ? 's' : ''} connected`;
            } else if (type === 'rotation_update') {
                targetRotation = payload;
            }
        } catch (e) {
            // ignore malformed messages
        }
    };

    ws.onclose = () => {
        // Optionally, try to reconnect after a delay
        setTimeout(initSocket, 1000);
    };

    ws.onerror = (event) => {
        console.error('WebSocket error:', event);
    };
}

// Initialize the 3D scene
function init() {
    // Get container
    container = document.getElementById('sphere-container');
    // Create scene
    scene = new THREE.Scene();
    scene.background = new THREE.Color(0xf0f2f5);
    
    // Create camera
    camera = new THREE.PerspectiveCamera(75, container.clientWidth / container.clientHeight, 0.1, 1000);
    camera.position.z = 3;
    
    // Create renderer
    renderer = new THREE.WebGLRenderer({ antialias: true });
    renderer.setSize(container.clientWidth, container.clientHeight);
    container.appendChild(renderer.domElement);
    
    // Create sphere
    const geometry = new THREE.SphereGeometry(1, 32, 32);
    
    // Create a grid texture for the sphere
    const canvas = document.createElement('canvas');
    const size = 128;
    canvas.width = size * 2;
    canvas.height = size;
    const ctx = canvas.getContext('2d');
    
    // Draw grid on canvas
    ctx.fillStyle = '#2c3e50';
    ctx.fillRect(0, 0, size * 2, size);
    
    ctx.strokeStyle = '#3498db';
    ctx.lineWidth = 2;
    
    // Draw longitude lines
    for (let i = 0; i <= 10; i++) {
        const x = (i / 10) * size * 2;
        ctx.beginPath();
        ctx.moveTo(x, 0);
        ctx.lineTo(x, size);
        ctx.stroke();
    }
    
    // Draw latitude lines
    for (let i = 0; i <= 5; i++) {
        const y = (i / 5) * size;
        ctx.beginPath();
        ctx.arc(size, size / 2, y / 2, 0, Math.PI * 2);
        ctx.stroke();
    }
    
    const texture = new THREE.CanvasTexture(canvas);
    const material = new THREE.MeshBasicMaterial({ 
        map: texture,
        wireframe: false,
        side: THREE.DoubleSide
    });
    
    sphere = new THREE.Mesh(geometry, material);
    scene.add(sphere);
    
    // Add lights
    const ambientLight = new THREE.AmbientLight(0xffffff, 0.5);
    scene.add(ambientLight);
    
    const directionalLight = new THREE.DirectionalLight(0xffffff, 0.8);
    directionalLight.position.set(1, 1, 1);
    scene.add(directionalLight);
    
    // Add event listeners
    container.addEventListener('mousedown', onMouseDown);
    container.addEventListener('mousemove', onMouseMove);
    container.addEventListener('mouseup', onMouseUp);
    container.addEventListener('mouseleave', onMouseUp);
    // Touch events for mobile
    container.addEventListener('touchstart', onTouchStart, { passive: false });
    container.addEventListener('touchmove', onTouchMove, { passive: false });
    container.addEventListener('touchend', onTouchEnd);
    container.addEventListener('touchcancel', onTouchEnd);
    
    // Handle window resize
    window.addEventListener('resize', onWindowResize);
    
    // Connect to WebSocket server
    initSocket();
    
    // Start animation loop
    animate();
}

// Handle mouse down event
function onMouseDown(event) {
    isDragging = true;
    previousMousePosition = {
        x: event.clientX,
        y: event.clientY
    };
    container.style.cursor = 'grabbing';
}

// Handle mouse move event
function onMouseMove(event) {
    if (!isDragging) return;
    
    const deltaX = event.clientX - previousMousePosition.x;
    const deltaY = event.clientY - previousMousePosition.y;
    
    // Update target rotation based on mouse movement
    targetRotation.y += deltaX * 0.01;
    targetRotation.x += deltaY * 0.01;
    
    // Send rotation update to server
    if (ws && ws.readyState === WebSocket.OPEN) {
        ws.send(JSON.stringify({ type: 'rotate', payload: targetRotation }));
    }
    
    previousMousePosition = {
        x: event.clientX,
        y: event.clientY
    };
}

// Handle mouse up event
function onMouseUp() {
    isDragging = false;
    container.style.cursor = 'grab';
}

// Handle touch start event
function onTouchStart(event) {
    if (event.touches && event.touches.length > 0) {
        isDragging = true;
        const t = event.touches[0];
        previousMousePosition = { x: t.clientX, y: t.clientY };
        // Prevent page scroll/zoom while interacting
        event.preventDefault();
    }
}

// Handle touch move event
function onTouchMove(event) {
    if (!isDragging) return;
    if (event.touches && event.touches.length > 0) {
        const t = event.touches[0];
        const deltaX = t.clientX - previousMousePosition.x;
        const deltaY = t.clientY - previousMousePosition.y;

        // Update target rotation based on touch movement (same scale as mouse)
        targetRotation.y += deltaX * 0.01;
        targetRotation.x += deltaY * 0.01;

        // Send rotation update to server
        if (ws && ws.readyState === WebSocket.OPEN) {
            ws.send(JSON.stringify({ type: 'rotate', payload: targetRotation }));
        }

        previousMousePosition = { x: t.clientX, y: t.clientY };
        // Prevent page scroll/zoom while interacting
        event.preventDefault();
    }
}

// Handle touch end/cancel event
function onTouchEnd() {
    isDragging = false;
}

// Handle window resize
function onWindowResize() {
    camera.aspect = container.clientWidth / container.clientHeight;
    camera.updateProjectionMatrix();
    renderer.setSize(container.clientWidth, container.clientHeight);
}

// Animation loop
function animate() {
    requestAnimationFrame(animate);
    
    // Smoothly interpolate to target rotation
    currentRotation.x += (targetRotation.x - currentRotation.x) * 0.1;
    currentRotation.y += (targetRotation.y - currentRotation.y) * 0.1;
    
    // Apply rotation to sphere
    sphere.rotation.x = currentRotation.x;
    sphere.rotation.y = currentRotation.y;
    
    renderer.render(scene, camera);
}

// Start the application
init();
