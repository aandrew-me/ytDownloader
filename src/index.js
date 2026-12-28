import { getId } from "./utils.js";

const videoToggle = getId("videoToggle");
const audioToggle = getId("audioToggle");
const loadingMsg = getId("loadingWrapper");


// Video and audio toggle

videoToggle.addEventListener("click", (event) => {
	selectVideo()
});

audioToggle.addEventListener("click", (event) => {
	selectAudio()
});

/////////////
export function selectVideo(){
	localStorage.setItem("defaultWindow", "video")
	videoToggle.querySelector("button").setAttribute("aria-pressed", "true");
	audioToggle.querySelector("button").setAttribute("aria-pressed", "false");
	getId("audioList").style.display = "none";
	getId("audioExtract").style.display = "none";
	getId("videoList").style.display = "block";
	const outputCard = getId("homeOutputFormatCard");
	if (outputCard) outputCard.style.display = "flex";
}
window.selectVideo = selectVideo;

export function selectAudio(remember = true){
	if (remember) localStorage.setItem("defaultWindow", "audio")
	audioToggle.querySelector("button").setAttribute("aria-pressed", "true");
	videoToggle.querySelector("button").setAttribute("aria-pressed", "false");
	getId("videoList").style.display = "none";
	getId("audioList").style.display = "block";
	getId("audioExtract").style.display = "block";
	const outputCard = getId("homeOutputFormatCard");
	if (outputCard) outputCard.style.display = "none";
}
window.selectAudio = selectAudio;