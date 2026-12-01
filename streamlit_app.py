"""Serve Japonés en contexto from Streamlit Community Cloud."""

from html import escape
from os import getenv

import streamlit as st

from web_bundle import build_html

st.set_page_config(page_title="Japonés en contexto", page_icon="🍜", layout="wide")
st.html("""
<style>
  .stMainBlockContainer { padding: 0 !important; }
  .stMainBlockContainer iframe { height: 100dvh !important; display: block; }
  [data-testid="stHeader"] { background: transparent; pointer-events: none; }
  [data-testid="stToolbar"] { display: none; }
</style>
""")
html = build_html()
if endpoint := getenv("RESTAURANT_TEXT_API_URL"):
    html = html.replace(
        "</head>",
        f'<meta name="restaurant-text-api" content="{escape(endpoint, quote=True)}">\n</head>',
        1,
    )
st.iframe(html, height=800, alt="Japonés en contexto")
