<script lang="ts">
  let { text }: { text: string } = $props()
</script>

<!-- letters rise one by one; screen readers get the plain word -->
<span class="sr-only">{text}</span><span aria-hidden="true">{#each [...text] as char}<span class="gl">{char}</span>{/each}</span>
