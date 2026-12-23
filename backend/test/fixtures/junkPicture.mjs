// Two files as announced, but not pictures: what a taken-over decoder might send.
process.stdout.write(JSON.stringify({ width: 10, height: 10, smallBytes: 4, largeBytes: 13 }) + "\n<svg<script>1</s>");
