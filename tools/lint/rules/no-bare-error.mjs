export default {
  create(context) {
    return {
      NewExpression(node) {
        if (node.callee.name === "Error")
          context.report({ node, message: "Use a named error so callers can distinguish failures." })
      },
    }
  },
}
